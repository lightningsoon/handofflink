import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { seal, unseal } from '../seal.mjs';
import { unpack, emptySeal, promptFor } from '../handoff.mjs';
import { start } from '../server.mjs';
const sample = '# 交接文档\n## 目标\n完成离线播放。\n## 位置\n主机 example.local 路径 /demo/player';
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mh-test-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}
test('local encryption interoperates with Web Crypto and authenticates title, key and data', async () => {
  const { key, envelope } = seal('试验项目', sample);
  const k = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), 'AES-GCM', false, [
    'decrypt',
  ]);
  const decoded = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: Buffer.from(envelope.iv, 'base64url'),
      additionalData: Buffer.from(envelope.title),
    },
    k,
    Buffer.from(envelope.box, 'base64url'),
  );
  assert.equal(Buffer.from(decoded).toString(), sample);
  assert.throws(() => unseal({ ...envelope, title: '改动' }, key));
  assert.throws(() => unseal(envelope, seal('其他', sample).key));
  const raw = Buffer.from(envelope.box, 'base64url');
  raw[0] ^= 1;
  assert.throws(() => unseal({ ...envelope, box: raw.toString('base64url') }, key));
});
test('local CLI keeps the key separate and refuses to overwrite it', (t) => {
  const dir = temp(t),
    path = (n) => join(dir, n);
  writeFileSync(path('task.md'), sample);
  const run = (...args) => execFileSync(process.execPath, ['seal.mjs', ...args], { stdio: 'pipe' });
  const args = ['seal', path('task.md'), path('task.key'), path('envelope.json'), '示例'];
  const log = run(...args).toString();
  const secret = readFileSync(path('task.key'), 'utf8').trim();
  if (process.platform !== 'win32') assert.equal(statSync(path('task.key')).mode & 0o777, 0o600);
  assert(!log.includes(secret));
  assert.throws(() => run(...args));
  run('open', path('envelope.json'), path('task.key'), path('plain.md'));
  assert.equal(readFileSync(path('plain.md'), 'utf8'), sample);
});
test('encrypted relay rejects downgrades, shows title, exports and archives only ciphertext', async (t) => {
  const { server, hub } = start({ dir: temp(t) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((res) => server.close(res)));
  const slot = await hub.relay({ action: 'create', secure: true });
  const uri = 'http://127.0.0.1:' + server.address().port + '/r?k=' + slot.token;
  const read = async () => (await fetch(uri, { headers: { accept: 'application/json' } })).json();
  const write = (body) =>
    fetch(uri, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: slot.revision, ...body }),
    });
  assert.equal(slot.content, emptySeal);
  assert.equal((await read()).secure, true);
  const user = await hub.account('register', { name: 'user1', password: 'temporary test password' });
  const actor = hub.identify(user.cookie);
  await assert.rejects(hub.relay({ ...slot, action: 'claim' }, actor));
  const { key, envelope } = seal('试验项目', sample);
  for (const item of [
    { content: sample },
    { envelope, key },
    { envelope: { ...envelope, key } },
    { envelope: { ...envelope, iv: 'wrong' } },
  ])
    assert.equal((await write(item)).status, 400);
  const saved = await write({ envelope });
  assert.equal(saved.status, 200);
  const html = await (await fetch(uri)).text();
  assert(
    html.includes(envelope.title) &&
      !html.includes(envelope.box) &&
      !html.includes('example.local') &&
      !html.includes(key),
  );
  const loaded = await read();
  assert.equal(unseal(loaded.envelope, key), sample);
  const file = await (await fetch(uri + '&download=1')).json();
  assert.deepEqual(file, envelope);
  const moved = await hub.relay(
    { action: 'claim', revision: loaded.revision, token: slot.token },
    actor,
  );
  const row = hub.use(actor, 'read_memory', { address: moved.project });
  assert.equal(unseal(unpack(row.content), key), sample);
  assert(!row.content.includes('example.local') && !row.content.includes(key));
  assert.equal((await fetch(uri)).status, 410);
  const repeat = await hub.relay({ action: 'create', secure: true, content: row.content });
  assert.equal(unseal(unpack(repeat.content), key), sample);
});
test('one prompt covers sync, environment and conflict handling', () => {
  const url = 'https://example.invalid/r?k=test';
  for (const secure of [false, true]) {
    const a = promptFor(url, secure),
      b = promptFor(url, secure);
    for (const text of [url, '目标', '主机', '工作目录', '进度', '未完成', '验收', 'POST'])
      assert(a.includes(text));
    assert(a === b && a.includes('diff') && a.includes('update'));
    assert(b.includes(url) && b.includes('接手') && b.includes('GET'));
    assert.equal(a.includes('AES-256-GCM'), secure);
  }
});
