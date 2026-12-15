// Optional local-only tool. No network, no keys in arguments or standard output.
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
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
export function unseal(envelope, key) {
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
  if (command === 'seal' && input && keyFile && output && title) {
    const { key, envelope } = seal(title, readFileSync(input, 'utf8'));
    write(keyFile, key + '\n');
    write(output, JSON.stringify(envelope));
    console.log('已在本地生成单独的密钥文件。仅提交加密包，密钥请另行保管。');
  } else if (command === 'open' && input && keyFile && output) {
    const data = JSON.parse(readFileSync(input, 'utf8'));
    write(output, unseal(data.envelope ?? data, readFileSync(keyFile, 'utf8').trim()));
    console.log('已验证并在本地解密交接文档。');
  } else {
    console.error(
      'node seal.mjs seal task.md task.key task.json "标题"\\nnode seal.mjs open task.json task.key restored.md',
    );
    process.exitCode = 1;
  }
}
