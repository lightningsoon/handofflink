import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homepageUsage } from '../usage.mjs';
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
      headers: { 'content-type': 'application/json', 'x-handofflink': '1', ...auth },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, status);
    return r.json();
  };
  const home = async () => (await fetch(url + '/api/usage?view=home')).json();
  const before = await summary();
  const real = await home();
  assert.equal(real.includesExamples, false);
  assert.equal(real.total.libraries, before.total.libraries);
  const displayed = homepageUsage(before, '2036-02-28');
  assert.equal(displayed.includesExamples, true);
  for (const [k, n] of Object.entries({ libraries: 128, interactions: 356, registrations: 2 })) {
    assert.equal(displayed.total[k], before.total[k] + n);
    assert.equal(
      displayed.series.reduce((v, r, i) => v + r.counts[k] - (before.series[i].counts?.[k] ?? 0), 0),
      n,
    );
  }
  assert.deepEqual(await summary(), before);
  assert.equal(before.series.length, 30);
  const name = 'sample' + randomUUID().slice(0, 8);
  const registration = { action: 'register', name, password: 'private example password' };
  await send('/api/session', registration);
  await send('/api/session', registration, 409);
  const { token, revision } = await send('/api/relay', { action: 'create' });
  const address = '/r?k=' + token;
  assert.equal((await home()).total.libraries, before.total.libraries + 1);
  const update = { revision, content: 'private example' };
  await send(address, { ...update, op: 'diff' });
  await send(address, update);
  await send(address, update, 409);
  await send('/api/relay', { action: 'peek', token, revision });
  const actor = await hub.guest();
  const auth = { authorization: 'Bearer ' + actor.key };
  const initial = await send(
    '/api/hub',
    { action: 'save_memory', args: { address: 'demo', baseVersion: 'new', content: 'private example' } },
    200,
    auth,
  );
  await send(
    '/api/hub',
    {
      action: 'save_memory',
      args: { address: 'demo', baseVersion: initial.version, content: 'updated progress' },
    },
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
    libraries: before.total.libraries + 2,
    interactions: before.total.interactions + 6,
    memories: before.total.memories + 3,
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
  const aged = homepageUsage(c, '2036-02-28');
  assert.equal(aged.total.libraries, displayed.total.libraries + 2);
  assert.equal(aged.series[0].counts.libraries, 0);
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
test('sample history stays on the homepage and never enters the stored counters', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'homepage-'));
  const { server } = start({
    dir,
    now: () => Date.parse('2036-02-28T02:00:00Z'),
    sampleEnd: '2036-02-28',
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const read = async (path) => (await fetch(base + '/api/usage' + path)).json();
  assert.equal((await fetch(base + '/guide')).status, 200);
  const sample = await read('?view=home');
  assert.equal(sample.includesExamples, true);
  assert.deepEqual(sample.total, { libraries: 128, interactions: 356, registrations: 2 });
  assert.deepEqual((await read('')).total, {
    libraries: 0,
    memories: 0,
    interactions: 0,
    registrations: 0,
  });
  assert.deepEqual(await read('?view=home'), sample);
});
