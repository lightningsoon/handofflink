import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { lstatSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const fingerprint = (key) => digest(Buffer.from(key, 'base64url'));
const anchor = ({ title, iv, box }) => digest(JSON.stringify([title, iv, box]));
const directory = () => {
  const configured = process.env.HANDOFFLINK_KEY_DIR || process.env.MEMORY_HUB_KEY_DIR;
  if (configured) return resolve(configured);
  // Use an existing vault in place so that upgrades cannot orphan local keys.
  const previous = join(homedir(), '.memory-hub', 'keys');
  return existsSync(previous) ? previous : join(homedir(), '.handofflink', 'keys');
};
export const warning =
  '密钥丢失后，账号和服务器都无法恢复正文。请独立备份整个密钥目录，不要在聊天中展示密钥。';
function safe(file, dir = false) {
  const info = lstatSync(file);
  if (
    !(dir ? info.isDirectory() : info.isFile()) ||
    (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))
  )
    throw Error('密钥目录或文件权限不安全，需要当前用户独占。');
}
function read(file) {
  safe(file);
  return readFileSync(file, 'utf8').trim();
}
function write(file, data) {
  writeFileSync(file, data + '\n', { flag: 'wx', mode: 0o600, flush: true });
}
function path(id, ext) {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw Error('请输入完整的 SHA-256 指纹。');
  return join(directory(), id + ext);
}
function receipt(title, hash) {
  return {
    title,
    keySha256: hash,
    command: 'node seal.mjs locate ' + hash,
    warning,
    display: '请在回复中展示标题、指纹和可在自部署包目录运行的命令，提醒用户独立备份，切勿输出密钥。',
  };
}
function verify(hash) {
  const key = read(path(hash, '.key'));
  if (!/^[\w-]{43}$/.test(key) || fingerprint(key) !== hash) throw Error('密钥文件指纹不匹配。');
  return key;
}
export function locate(hash) {
  safe(directory(), true);
  verify(hash);
  const meta = JSON.parse(read(path(hash, '.json')));
  if (hash !== meta.keySha256) throw Error('索引不匹配。');
  return { ...receipt(meta.title, hash), file: path(hash, '.key') };
}
export function remember(envelope, key, scope = '') {
  const dir = directory();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  safe(dir, true);
  const id = anchor(envelope),
    hash = fingerprint(key);
  const file = path(hash, '.key'),
    meta = path(hash, '.json'),
    index = path(id, '.index');
  if (!existsSync(file)) write(file, key);
  verify(hash);
  if (!existsSync(meta))
    write(
      meta,
      JSON.stringify({ title: envelope.title, keySha256: hash, created: new Date().toISOString() }),
    );
  const ref = JSON.stringify({ hash, scope: digest(scope) });
  if (!existsSync(index)) write(index, ref);
  if (read(index) !== ref) throw Error('本地索引存在冲突。');
  return receipt(envelope.title, hash);
}
export function lookup(envelope, scope) {
  safe(directory(), true);
  const { hash, scope: bound } = JSON.parse(read(path(anchor(envelope), '.index')));
  if (scope !== undefined && bound !== digest(scope)) throw Error('交接来源与本地记录不匹配。');
  const key = verify(hash);
  return { key, receipt: receipt(envelope.title, hash) };
}
