import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { start } from '../server.mjs';
import { library } from '../store.mjs';
import { releaseChecks, period, newer } from '../updates.mjs';
import { encryptedClient } from '../local-mcp.mjs';
import { unpack, promptFor } from '../handoff.mjs';
import { createHash } from 'node:crypto';
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mh-direct-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}
async function service(t, storage) {
  const dir = temp(t);
  const { server, hub } = start({ dir, storage });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((done) => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const guest = await hub.guest();
  async function invoke(name, args = {}, key = guest.key) {
    const response = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: name ? 'tools/call' : 'tools/list',
        params: { name, arguments: args },
      }),
    });
    assert.equal(response.status, 200);
    const { result } = await response.json();
    if (!name) return result.tools;
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  return { origin, guest, hub, invoke };
}
async function exchange(t, storage) {
  const { invoke, hub, guest } = await service(t, storage);
  for (const op of ['resume_task', 'handoff_task']) assert((await invoke()).some((x) => x.name === op));
  const first = await invoke('resume_task');
  assert.equal(first.version, 'new');
  assert(first.instructions.includes('操作位置'));
  const a = await invoke('handoff_task', { baseVersion: first.version, content: '# 测试\n进度 10%' });
  assert(a.committed && a.expiresAt > Date.now());
  const b = await invoke('handoff_task', {
    baseVersion: a.version,
    patch: [{ before: '10%', after: '75%' }],
  });
  assert(b.committed);
  const c = await invoke('resume_task');
  assert.equal(c.content, '# 测试\n进度 75%');
  const same = await invoke('handoff_task', { baseVersion: b.version, content: c.content });
  assert.equal(same.committed, false);
  assert.equal(same.version, b.version);
  await assert.rejects(invoke('handoff_task', { baseVersion: a.version, content: 'stale' }), /版本/);
  await assert.rejects(
    invoke('handoff_task', { baseVersion: b.version, content: c.content, key: 'invalid' }),
    /参数/,
  );
  const actor = await hub.identify(guest.key, 'key');
  const { history } = await hub.use(actor, 'task_history', { address: 'handoff' });
  assert.equal(history.length, 2);
  assert.equal(history[0].parent, a.version);
  assert.equal(history[0].changes[0].after, '75%');
  assert.equal((await invoke('resume_task', {}, (await hub.guest()).key)).version, 'new');
  assert.equal((await invoke('resume_task', { address: 'other' })).version, 'new');
}
test('authenticated one-sentence handoff uses one private inbox with patch history and CAS', (t) =>
  exchange(t));
test('encrypted bridge can resume on a separate client, refuses lost keys and keeps secrets off server', async (t) => {
  const { origin, guest, hub, invoke } = await service(t);
  const keys = temp(t);
  const old = process.env.MEMORY_HUB_KEY_DIR;
  process.env.MEMORY_HUB_KEY_DIR = keys;
  t.after(() => {
    if (old === undefined) delete process.env.MEMORY_HUB_KEY_DIR;
    else process.env.MEMORY_HUB_KEY_DIR = old;
  });
  const a = encryptedClient(origin, guest.key),
    b = encryptedClient(origin, guest.key);
  const title = '示例',
    content = '机密内容 示例';
  const first = await a('handoff_task', { baseVersion: 'new', title, content });
  assert.equal(first.localKey.title, title);
  const { keySha256: hash, command } = first.localKey;
  assert.equal(command, 'node seal.mjs locate ' + hash);
  const path = join(keys, hash + '.key'),
    key = readFileSync(path, 'utf8').trim();
  assert.equal(hash, createHash('sha256').update(Buffer.from(key, 'base64url')).digest('hex'));
  assert(!JSON.stringify(first).includes(key));
  assert.equal((await b('resume_task', {})).content, content);
  const second = await b('handoff_task', {
    baseVersion: first.version,
    patch: [{ before: '示例', after: '已更新' }],
  });
  assert.equal(second.localKey.keySha256, hash);
  const actor = hub.identify(guest.key, 'key');
  const row = hub.use(actor, 'read_memory', { address: 'handoff-private' });
  assert.equal(unpack(row.content).patches.length, 1);
  assert(!row.content.includes(key) && !row.content.includes('机密内容'));
  assert.equal((await a('resume_task', {})).content, '机密内容 已更新');
  await assert.rejects(invoke('resume_task', { address: 'handoff-private' }), /密钥/);
  await assert.rejects(
    invoke('handoff_task', {
      address: 'handoff-private',
      baseVersion: second.version,
      content: 'plain',
    }),
    /密文/,
  );
  rmSync(path);
  await assert.rejects(
    a('handoff_task', { baseVersion: second.version, content: 'override' }),
    /原始密钥/,
  );
  assert.equal(hub.use(actor, 'read_memory', { address: 'handoff-private' }).version, second.version);
  assert.throws(() => encryptedClient('http://example.org', guest.key));
});
test('local command locates a key by hash without printing it, refuses tampering', (t) => {
  const dir = temp(t),
    env = { ...process.env, MEMORY_HUB_KEY_DIR: join(dir, 'vault') };
  const run = (...args) =>
    execFileSync(process.execPath, ['seal.mjs', ...args], { env, stdio: 'pipe', encoding: 'utf8' });
  const txt = join(dir, 'in.md'),
    out = join(dir, 'out.json'),
    restored = join(dir, 'out.md');
  writeFileSync(txt, '交接正文');
  const rec = JSON.parse(run('vault', txt, out, '标题'));
  const result = JSON.parse(run('locate', rec.keySha256));
  const key = readFileSync(result.file, 'utf8').trim();
  assert(!(JSON.stringify(result) + JSON.stringify(rec)).includes(key));
  assert.equal(result.title, '标题');
  if (process.platform !== 'win32') assert.equal(statSync(result.file).mode & 0o777, 0o600);
  run('open-local', out, restored);
  assert.equal(readFileSync(restored, 'utf8'), '交接正文');
  writeFileSync(result.file, 'X'.repeat(43));
  assert.throws(() => run('locate', rec.keySha256));
  assert.throws(() => run('locate', '../bad'));
  const p = promptFor('https://example.org', true);
  for (const word of ['密钥丢失', '标题', 'SHA-256', 'node seal.mjs locate', '备份'])
    assert(p.includes(word));
});
async function checks(a, b) {
  let ts = Date.now(),
    calls = 0;
  const options = {
    clock: () => ts,
    request: async (url, opt) => {
      assert.equal(url, 'https://api.github.com/repos/lightningsoon/memory-hub-backup/releases/latest');
      assert(!opt.body && !opt.headers.Authorization);
      calls++;
      return Response.json({ tag_name: 'v10.2.0' });
    },
  };
  const first = releaseChecks(a, options),
    other = releaseChecks(b, options);
  await first.toggle(true);
  await first.check(true);
  assert.equal(calls, 1);
  ts += period - 1;
  await other.check();
  assert.equal(calls, 1);
  ts++;
  await Promise.all([first.check(), other.check()]);
  assert.equal(calls, 2);
  assert((await first.status()).available);
  await other.toggle(false);
  ts += period;
  await first.check();
  assert.equal(calls, 2);
  assert((await first.status()).warning.includes('模型'));
  await first.toggle(true);
  await releaseChecks(a, { ...options, enabled: false }).check(true);
  assert.equal(calls, 2);
  await first.check();
  assert.equal(calls, 3);
  await releaseChecks(a, {
    ...options,
    request: async () => Response.json({ tag_name: 'untrusted' }),
  }).check(true);
  const state = await other.status();
  assert(state.failed);
  assert.equal(state.latest, 'v10.2.0');
  assert(newer('v0.10.0', '0.9.10'));
  assert(!newer('v0.8.0', '0.8.0'));
}
test('30-day checks persist across SQLite restarts and honor both opt-outs', async (t) => {
  const dir = temp(t),
    a = library({ dir }),
    b = library({ dir });
  try {
    await checks(a, b);
    await releaseChecks(a).toggle(false);
  } finally {
    a.close();
    b.close();
  }
  const c = library({ dir });
  try {
    assert.equal((await releaseChecks(c).status()).enabled, false);
  } finally {
    c.close();
  }
});
test(
  'PostgreSQL handoff and a single monthly check across replicas',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { postgres } = await import('../postgres.mjs');
    const a = await postgres({ url: process.env.TEST_DATABASE_URL }),
      b = await postgres({ url: process.env.TEST_DATABASE_URL });
    try {
      await checks(a, b);
    } finally {
      await b.close();
    }
    await exchange(t, a);
  },
);
test('manual staging uses a fixed origin and verifies the release digest before returning bytes', async () => {
  const { downloadRelease } = await import('../updates.mjs');
  const bytes = Buffer.from('example archive');
  const asset = {
    name: 'Memory-Hub-Backup-selfhost.zip',
    size: bytes.length,
    digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
  const request = async (url) => {
    if (url.startsWith('https://api.github.com/'))
      return Response.json({ tag_name: 'v12.0.0', assets: [asset] });
    assert.equal(
      url,
      'https://github.com/lightningsoon/memory-hub-backup/releases/download/v12.0.0/' + asset.name,
    );
    return new Response(bytes);
  };
  assert.deepEqual((await downloadRelease(request)).bytes, bytes);
  assert.equal(await downloadRelease(request, '12.0.0'), null);
  asset.digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(downloadRelease(request), /校验失败/);
});
