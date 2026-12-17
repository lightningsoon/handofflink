import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { start } from '../server.mjs';

async function site(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'static-site-'));
  const { server } = start({ dir, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  return (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
}
test('first response includes styled home and guide without an account request', async (t) => {
  const get = await site(t, { guests: false, registration: false });
  for (const [path, heading] of [
    ['/', '换个 AI'],
    ['/guide', '交接使用指南'],
  ]) {
    const res = await get(path);
    const html = await res.text();
    assert.ok(html.includes(heading));
    assert.match(html, /<title>[^<]*HandoffLink/);
    assert.match(html, /class="logo"[^>]*>[^<]*<img[^>]*>HandoffLink/);
    if (path === '/') {
      assert.ok(html.includes('>One link, any agent.<'));
      assert.ok(html.includes('/lightningsoon/handofflink/releases/latest/download/HandoffLink-selfhost.zip'));
    }
    if (path === '/') assert.match(html, /不登录，临时链接交接/);
    assert.match(html, /data-guests="false"/);
    if (path === '/') assert.match(html, /临时中转已关闭/);
    const css = html.match(/<style>(.*?)<\/style>/s)[1];
    const hash = createHash('sha256').update(css).digest('base64');
    assert.ok(res.headers.get('content-security-policy').includes("'sha256-" + hash + "'"));
    assert.ok(!html.includes('unsafe-inline') && !html.includes('localhost'));
    const again = await get(path, { headers: { 'if-none-match': res.headers.get('etag') } });
    assert.equal(again.status, 304);
  }
});
test('versioned script is compressed and reusable, API and handoff responses stay uncached', async (t) => {
  const get = await site(t);
  const page = await get('/', { headers: { 'accept-encoding': 'br' } });
  const html = await page.text();
  const url = html.match(/src="(\/main\.js\?v=[a-f0-9]+)"/)[1];
  const js = await get(url, { headers: { 'accept-encoding': 'br, gzip' } });
  assert.match(js.headers.get('cache-control'), /immutable/);
  assert.equal(js.headers.get('content-encoding'), 'br');
  assert.equal(js.headers.get('vary'), 'Accept-Encoding');
  assert.ok(
    Number(js.headers.get('content-length')) + Number(page.headers.get('content-length')) < 40960,
  );
  const original = await js.text();
  for (const [header, encoding] of [
    ['gzip, br;q=0', 'gzip'],
    ['identity', null],
    ['br;q=0.2,gzip;q=1', 'gzip'],
  ]) {
    const r = await get('/main.js?v=old', { headers: { 'accept-encoding': header } });
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    assert.equal(r.headers.get('content-encoding'), encoding);
    assert.equal(await r.text(), original);
  }
  const status = await get('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-handofflink': '1' },
    body: JSON.stringify({ action: 'status' }),
  });
  assert.equal(status.status, 200);
  for (const r of [status, await get('/r?k=' + '0'.repeat(64)), await get('/api/usage')]) {
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.equal(r.headers.get('content-encoding'), null);
  }
});
