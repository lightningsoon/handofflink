import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { start } from '../server.mjs';
import { archive } from '../archive.mjs';
import { encryptedClient } from '../local-mcp.mjs';

async function exercise(t, storage) {
  const dir = mkdtempSync(join(tmpdir(), 'mh-agents-'));
  const { server } = start({ dir, storage });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const old = process.env.HANDOFFLINK_KEY_DIR;
  process.env.HANDOFFLINK_KEY_DIR = join(dir, 'keys');
  t.after(async () => {
    if (old === undefined) delete process.env.HANDOFFLINK_KEY_DIR;
    else process.env.HANDOFFLINK_KEY_DIR = old;
    await new Promise((done) => server.close(done));
    rmSync(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  async function post(path, data, key, status = 200) {
    const r = await fetch(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-HandoffLink': '1',
        ...(key ? { authorization: 'Bearer ' + key } : { cookie }),
      },
      body: JSON.stringify(data),
    });
    const result = await r.json();
    assert.equal(r.status, status, result.error);
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    return result;
  }
  let owner;
  const manage = (action, args = {}, status) =>
    post('/api/session', { action, owner, ...args }, null, status);
  async function call(ai, name, args = {}, status = 200) {
    const { result } = await post(
      '/mcp',
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      ai.key,
      status,
    );
    if (status !== 200) return;
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  await manage('guest');
  owner = (await manage('status')).actor.id;
  const a = await manage('add_ai', { name: '开发' }),
    b = await manage('add_ai', { name: '开发' }),
    c = await manage('add_ai', { name: '测试' });
  assert.notEqual(a.aiId, b.aiId);
  assert.notEqual(a.key, b.key);
  assert.equal((await manage('status')).agents.length, 3);
  const first = await call(a, 'handoff_task', { baseVersion: 'new', content: 'one' });
  assert.equal(first.agent.id, a.aiId);
  assert.equal((await call(b, 'resume_task')).lastAuthor.id, a.aiId);
  await assert.rejects(
    call(b, 'handoff_task', { agent: a.aiId, baseVersion: first.version, content: 'fake' }),
    /参数/,
  );
  const attempts = await Promise.allSettled(
    [b, c].map((client, i) =>
      call(client, 'handoff_task', { baseVersion: first.version, content: 'v' + i }),
    ),
  );
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  const loser = attempts.findIndex((x) => x.status === 'rejected');
  assert.match(attempts[loser].reason.message, /版本/);
  const next = [b, c][loser];
  const latest = await call(next, 'resume_task');
  const merged = await call(next, 'handoff_task', {
    baseVersion: latest.version,
    content: latest.content + ' merged',
  });
  const history = await post(
    '/api/hub',
    { action: 'task_history', args: { address: 'handoff' } },
    a.key,
  );
  assert.equal(history.history[0].agent.id, next.aiId);
  assert.equal(history.history.length, 3);
  const found = await call(b, 'task_activity', { agent: '开发' });
  assert.equal(new Set(found.activity.map((i) => i.agent.id)).size, 2);
  await manage('rename_ai', { aiId: a.aiId, name: '后端' });
  const snapshot = await call(a, 'resume_task', { version: first.version });
  assert.equal(snapshot.historical, true);
  assert.equal(snapshot.content, 'one');
  assert.equal(snapshot.agent.name, '后端');
  assert.equal(snapshot.lastAuthor.name, '开发');
  assert.equal((await call(c, 'resume_task')).version, merged.version);
  const filtered = await call(c, 'task_activity', { agent: a.aiId });
  assert.deepEqual(
    filtered.activity.map((i) => i.operation),
    ['preview_backup', 'sync_task'],
  );
  assert.equal(
    (await call(c, 'task_activity', { before: filtered.activity[0].seq, agent: a.aiId })).activity
      .length,
    1,
  );
  const replacement = await manage('rotate_ai', { aiId: a.aiId });
  await call(a, 'resume_task', {}, 401);
  assert.equal((await call(replacement, 'resume_task')).agent.id, a.aiId);
  await manage('revoke_ai', { aiId: b.aiId });
  await call(b, 'resume_task', {}, 401);
  const localA = encryptedClient(base, replacement.key),
    localC = encryptedClient(base, c.key);
  const encrypted = await localA('handoff_task', { baseVersion: 'new', content: 'secret one' });
  const resumed = await localC('resume_task');
  assert.equal(resumed.lastAuthor.id, a.aiId);
  await localC('handoff_task', { baseVersion: resumed.version, content: 'secret two' });
  assert.equal((await localC('resume_task', { version: encrypted.version })).content, 'secret one');
  const traces = await localC('task_activity', { agent: a.aiId });
  assert.equal(traces.activity[0].version, encrypted.version);
  assert(!JSON.stringify(traces).includes('secret'));
  const account = await manage('register', {
    name: 'agent' + crypto.randomUUID().slice(0, 8),
    password: crypto.randomUUID(),
    claim: true,
    guestId: owner,
  });
  assert(account.recovery);
  const state = await manage('status');
  owner = state.actor.id;
  assert.equal(state.agents.length, 3);
  assert(state.agents.every((i) => !i.expires));
  await call(c, 'resume_task', {}, 401);
  const restored = await manage('rotate_ai', { aiId: c.aiId });
  assert.equal((await call(restored, 'resume_task')).version, merged.version);
  const { token, revision } = await post('/api/relay', { action: 'create' });
  const path = '/r?k=' + token,
    ai = { name: '校验', id: crypto.randomUUID() };
  const headers = {
    Accept: 'application/json',
    'X-HandoffLink-AI': encodeURIComponent(JSON.stringify(ai)),
  };
  assert.equal((await fetch(base + path, { headers })).status, 200);
  for (const op of ['diff', 'update']) await post(path, { ai, revision, op, content: 'hello' });
  const log = await (await fetch(base + path + '&activity=1', { headers })).json();
  assert.deepEqual(
    log.activity.map((e) => e.operation),
    ['update', 'diff', 'read_memory'],
  );
  assert(log.activity.every((i) => i.agent.source === 'link' && i.agent.id === 'link-' + ai.id));
  const claimed = await post('/api/relay', { action: 'claim', token, revision: log.revision });
  assert.equal((await call(restored, 'task_activity', { address: claimed.project })).activity.length, 3);
  if (!storage) {
    const db = new DatabaseSync(archive(dir));
    try {
      assert.equal(db.prepare('select count(*) n from credentials').get().n, 0);
      assert.equal(db.prepare('select count(*) n from ai_clients where hash is null').get().n, 3);
      assert(db.prepare('select count(*) n from ai_activity').get().n > 5);
    } finally {
      db.close();
    }
  }
  const other = await manage('guest');
  owner = (await manage('status')).actor.id;
  await manage('rotate_ai', { aiId: c.aiId }, 404);
  assert.deepEqual((await call(other, 'task_activity')).activity, []);
  await assert.rejects(call(other, 'resume_task', { version: first.version }), /版本/);
}
test('three independent assistants, concurrent merge, scoped history, key rotation, encrypted replay and link attribution', (t) =>
  exercise(t));
test(
  'PostgreSQL multi-assistant handoffs and guest migration',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { postgres } = await import('../postgres.mjs');
    await exercise(t, await postgres({ url: process.env.TEST_DATABASE_URL }));
  },
);
