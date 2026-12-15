import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { start } from '../server.mjs';
import { archive } from '../archive.mjs';
import { library } from '../store.mjs';
import { edit, difference } from '../changes.mjs';
import { seal, unseal, sealedDiff } from '../seal.mjs';
import { unpack } from '../handoff.mjs';

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('Unicode offsets, ambiguous text, sequential append and deletion', () => {
  assert.throws(() => edit('aa', [{ before: 'a', after: 'b' }]), { status: 409 });
  assert.equal(
    edit('😀aa', [
      { at: 1, before: 'a', after: '' },
      { before: '', after: ' 好' },
    ]).text,
    '😀a 好',
  );
  for (const [a, b] of [
    ['hello', 'hello'],
    ['😀🦊', '😀😆'],
    ['a b', 'a b c'],
    ['a b', 'a'],
  ])
    assert.equal(edit(a, difference(a, b)).text, b);
});
async function exercise(t, a, b) {
  const { token, revision } = await a.relay({ action: 'create' });
  const call = (action, args = {}, hub = a) => hub.relay({ token, action, ...args });
  const text = '背景\\n' + '固定内容'.repeat(500) + '\\n5 分钟';
  const first = await call('update', { revision, content: text });
  const update = { revision: first.revision, patch: [{ before: '5 分钟', after: '3 分钟' }] };
  const preview = await call('diff', update, b);
  assert.equal(preview.committed, false);
  assert.equal((await call('open')).content, text);
  assert.equal((await call('history')).history.length, 1);
  const results = await Promise.allSettled([call('update', update), call('update', update, b)]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(results.find((x) => x.status === 'rejected').reason.status, 409);
  const current = await call('open', {}, b);
  assert.equal(current.content, text.replace('5 分钟', '3 分钟'));
  const noop = await call('update', { revision: current.revision, patch: [] });
  assert(!noop.committed);
  const { history } = await call('history');
  assert.equal(history.length, 2);
  assert.equal(history[0].parent, first.revision);
  assert(JSON.stringify(history[0]).length < 350);
  assert.equal(edit(text, history[0].changes).text, current.content);
  const credentials = {
    name: 'test' + randomUUID().slice(0, 8),
    password: 'testing temporary password',
  };
  const user = await a.account('register', credentials);
  const me = await b.identify(user.cookie);
  const moving = { action: 'claim', token, revision: current.revision };
  const claims = await Promise.allSettled([a.relay(moving, me), b.relay(moving, me)]);
  assert.equal(claims.filter((x) => x.status === 'fulfilled').length, 1);
  const { project } = claims.find((x) => x.status === 'fulfilled').value;
  await assert.rejects(call('history'), { status: 410 });
  assert.deepEqual((await b.use(me, 'task_history', { address: project })).history, history);
  const guest = await a.guest();
  assert.deepEqual(
    (await b.use(await a.identify(guest.cookie), 'task_history', { address: project })).history,
    [],
  );
  return { credentials, project };
}
test('SQLite CAS, account ownership and archived changes', async (t) => {
  const dir = temp(t),
    a = library({ dir }),
    b = library({ dir });
  t.after(() => {
    a.close();
    b.close();
  });
  const { credentials, project } = await exercise(t, a, b);
  const restored = temp(t);
  copyFileSync(archive(dir), join(restored, 'memory.sqlite'));
  const c = library({ dir: restored });
  t.after(() => c.close());
  const login = await c.account('login', credentials);
  const user = c.identify(login.cookie);
  assert.equal(c.use(user, 'task_history', { address: project }).history.length, 2);
  const r = c.use(user, 'read_memory', { address: project });
  c.use(user, 'delete_project', { address: project, baseVersion: r.version });
  assert.equal(c.db.prepare('select count(*) as n from handoff_changes').get().n, 0);
});
test('encrypted chain transmits only encrypted edits and rejects tampering', async (t) => {
  const a = library({ dir: temp(t) });
  t.after(() => a.close());
  const { token, revision } = await a.relay({ action: 'create', secure: true });
  const text = 'do not disclose '.repeat(100) + 'project alpha';
  const { envelope, key } = seal('demo', text);
  const first = await a.relay({ action: 'save', token, revision, envelope });
  const encryptedPatch = sealedDiff(envelope, key, text + ' next');
  assert(JSON.stringify(encryptedPatch).length < JSON.stringify(envelope).length);
  const changes = { token, revision: first.revision, encryptedPatch };
  await a.relay({ ...changes, action: 'diff' });
  await a.relay({ ...changes, action: 'update' });
  const head = unpack((await a.relay({ action: 'open', token })).content);
  assert.equal(unseal(head, key), text + ' next');
  assert.equal(sealedDiff(head, key, text + ' next'), null);
  assert.throws(() => unseal({ ...head, patches: [encryptedPatch, encryptedPatch] }, key));
  const log = await a.relay({ action: 'history', token });
  assert.equal(log.history[0].kind, 'encrypted');
  assert(!JSON.stringify(log).includes('project alpha'));
  assert.throws(() => unseal({ ...head, patches: [{ ...encryptedPatch, title: 'invalid' }] }, key));
});
test(
  'PostgreSQL multi-instance registration and session revocation',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { postgres } = await import('../postgres.mjs');
    const url = process.env.TEST_DATABASE_URL;
    const a = await postgres({ url }),
      b = await postgres({ url });
    t.after(async () => {
      await a.close();
      await b.close();
    });
    const { credentials } = await exercise(t, a, b);
    const info = await a.account('login', credentials);
    const actor = await b.identify(info.cookie);
    const api = await b.manage('generate', { owner: actor.id }, info.cookie);
    assert.equal((await a.identify(api.key, 'key')).id, actor.id);
    await b.manage('logout', {}, info.cookie);
    assert.equal(await a.identify(info.cookie), null);
    const g = await a.guest(),
      prior = await b.identify(g.cookie);
    await b.use(prior, 'save_memory', { address: 'guest', baseVersion: 'new', content: 'temporary' });
    const bind = await a.account('login', { ...credentials, claim: true, guestId: prior.id }, g.cookie);
    assert.equal(await b.identify(g.key, 'key'), null);
    assert.equal(
      (await b.use(await b.identify(bind.cookie), 'read_memory', { address: 'guest' })).content,
      'temporary',
    );
  },
);
test('HTTP POST diff never persists and update adds one revision', async (t) => {
  const { server, hub } = start({ dir: temp(t) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { token, revision } = await hub.relay({ action: 'create', content: 'first' });
  const url = 'http://127.0.0.1:' + server.address().port + '/r?k=' + token;
  const post = async (op) =>
    (
      await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op, revision, patch: [{ before: 'first', after: 'new' }] }),
      })
    ).json();
  assert.equal((await post('diff')).committed, false);
  assert.equal((await post('update')).committed, true);
  assert.equal((await (await fetch(url + '&history=1')).json()).history.length, 2);
});
