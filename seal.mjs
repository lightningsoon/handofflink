import { remember, lookup, locate } from './vault.mjs';
import { difference, edit, validateText } from './changes.mjs';
// Optional local-only tool. No network, no keys in arguments or standard output.
import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { prefix, unpack } from './handoff.mjs';
export function seal(title, markdown, key = randomBytes(32)) {
  if (!markdown.trim()) throw Error('Empty document');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(title));
  const box = Buffer.concat([
    cipher.update(markdown, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64url');
  const envelope = { title, iv: nonce.toString('base64url'), box };
  const wire = prefix + JSON.stringify(envelope);
  if (!unpack(wire) || Buffer.byteLength(wire) > 65536)
    throw Error('Invalid title or encrypted document too long');
  return { key: key.toString('base64url'), envelope };
}
const sha = (body) => createHash('sha256').update(body).digest('hex');
export function sealedDiff(envelope, key, text) {
  validateText(text);
  const previous = unseal(envelope, key);
  if (previous === text) return null;
  const patch = difference(previous, text);
  const data = JSON.stringify({ base: sha(previous), patch });
  return seal(envelope.title, data, Buffer.from(key, 'base64url')).envelope;
}
export function unseal(envelope, key) {
  let text = openPart(envelope, key);
  for (const part of envelope.patches || []) {
    const { base, patch } = JSON.parse(openPart(part, key));
    if (base !== sha(text)) throw Error('加密增量基线不一致。');
    text = edit(text, patch).text;
  }
  return text;
}
function openPart(envelope, key) {
  if (!unpack(prefix + JSON.stringify(envelope)) || !/^[\w-]{43}$/.test(key))
    throw Error('Invalid envelope or key');
  const { iv, box, title } = envelope;
  const raw = Buffer.from(box, 'base64url');
  const cipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(key, 'base64url'),
    Buffer.from(iv, 'base64url'),
    { authTagLength: 16 },
  );
  cipher.setAAD(Buffer.from(title));
  cipher.setAuthTag(raw.subarray(-16));
  return Buffer.concat([cipher.update(raw.subarray(0, -16)), cipher.final()]).toString('utf8');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [command, input, keyFile, output, title] = process.argv.slice(2);
  const write = (name, value) => writeFileSync(name, value, { mode: 0o600, flag: 'wx' });
  if (command === 'locate' && input) {
    console.log(JSON.stringify(locate(input), null, 2));
  } else if (command === 'vault' && input && keyFile && output) {
    const { key, envelope } = seal(output, readFileSync(input, 'utf8'));
    const receipt = remember(envelope, key);
    write(keyFile, JSON.stringify(envelope));
    console.log(JSON.stringify(receipt, null, 2));
  } else if (command === 'open-local' && input && keyFile) {
    const data = JSON.parse(readFileSync(input, 'utf8')),
      envelope = data.envelope ?? data;
    const { key, receipt } = lookup(envelope);
    write(keyFile, unseal(envelope, key));
    console.log(JSON.stringify(receipt, null, 2));
  } else if (command === 'seal' && input && keyFile && output && title) {
    const { key, envelope } = seal(title, readFileSync(input, 'utf8'));
    write(keyFile, key + '\n');
    write(output, JSON.stringify(envelope));
    console.log('已在本地生成单独的密钥文件。仅提交加密包，密钥请另行保管。');
  } else if (command === 'diff' && input && keyFile && output && title) {
    const data = JSON.parse(readFileSync(input, 'utf8'));
    const key = readFileSync(keyFile, 'utf8').trim();
    const updated = readFileSync(title, 'utf8');
    const encryptedPatch = sealedDiff(data.envelope ?? data, key, updated);
    if (encryptedPatch) write(output, JSON.stringify(encryptedPatch));
    console.log(encryptedPatch ? '已生成加密增量。' : '内容未变化。');
  } else if (command === 'open' && input && keyFile && output) {
    const data = JSON.parse(readFileSync(input, 'utf8'));
    write(output, unseal(data.envelope ?? data, readFileSync(keyFile, 'utf8').trim()));
    console.log('已验证并在本地解密交接文档。');
  } else {
    console.error(
      'node seal.mjs vault task.md task.json "标题"\nnode seal.mjs locate SHA256\nnode seal.mjs open-local task.json restored.md\nnode seal.mjs seal task.md task.key task.json "标题"\\nnode seal.mjs open task.json task.key restored.md',
    );
    process.exitCode = 1;
  }
}
