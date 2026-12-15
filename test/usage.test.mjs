import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { start } from '../server.mjs';

async function verify(t, storage) {
  const dir = mkdtempSync(join(tmpdir(), 'daily-'));
  let clock = Date.parse('2036-02-28T15:59:59Z');
  const { server, hub } = start({ storage, dir, now: () => clock });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((done) => server.close(done));
    rmSync(dir, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  const summary = async () => {
    const r = await fetch(url + '/api/usage');
    assert.equal(r.status, 200);
    return r.json();
  };
  const send = async (path, body, status = 200, auth = {}) => {
    const r = await fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-memory-hub': '1', ...auth },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, status);
    return r.json();
  };
  const before = await summary();
  assert.equal(before.series.length, 30);
  const name = 'sample' + randomUUID().slice(0, 8);
  const registration = { action: 'register', name, password: 'private example password' };
  await send('/api/session', registration);
  await send('/api/session', registration, 409);
  const { token, revision } = await send('/api/relay', { action: 'create' });
  const address = '/r?k=' + token;
  const update = { revision, content: 'private example' };
  await send(address, { ...update, op: 'diff' });
  await send(address, update);
  await send(address, update, 409);
  await send('/api/relay', { action: 'peek', token, revision });
  const actor = await hub.guest();
  const auth = { authorization: 'Bearer ' + actor.key };
  await send(
    '/api/hub',
    { action: 'save_memory', args: { address: 'demo', baseVersion: 'new', content: 'private example' } },
    200,
    auth,
  );
  await send(
    '/mcp',
    { id: 1, method: 'tools/call', params: { name: 'resume_task', arguments: { address: 'demo' } } },
    200,
    auth,
  );
  const a = await summary();
  assert.deepEqual(a.total, {
    interactions: before.total.interactions + 5,
    memories: before.total.memories + 2,
    registrations: before.total.registrations + 1,
  });
  assert.ok(![name, token, 'private', actor.key].some((x) => JSON.stringify(a).includes(x)));
  assert.equal(a.series.at(-1).date, '2036-02-28');
  if (!storage) assert.equal(a.series[0].counts, null);
  clock += 1000;
  const b = await summary();
  assert.equal(b.series.at(-1).date, '2036-02-29');
  assert.equal(b.series.at(-1).counts.interactions, 0);
  clock += 30 * 86400000;
  const c = await summary();
  assert.deepEqual(c.total, a.total);
  assert.equal(c.series[0].counts.memories, 0);
}
test('daily totals and 30-day timeline on SQLite', (t) => verify(t));
test(
  'daily totals and 30-day timeline on PostgreSQL',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { postgres } = await import('../postgres.mjs');
    await verify(t, await postgres({ url: process.env.TEST_DATABASE_URL }));
  },
);
