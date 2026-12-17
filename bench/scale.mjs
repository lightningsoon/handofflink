// Run ONLY against a disposable local database named handoff_bench.
import pg from 'pg';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import http from 'node:http';
import { start } from '../server.mjs';
import { digest } from '../store.mjs';
import { postgres } from '../postgres.mjs';
const url = process.env.BENCH_DATABASE_URL;
const parsed = new URL(url);
if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/handoff_bench' || parsed.search)
  throw Error('Only an isolated local handoff_bench database is supported.');
const count = 10000;
if (process.argv[2] === 'worker') {
  const storage = await postgres({ url, size: 12, migrate: false });
  // All simulated users share one local address. The default production queue bound remains in place.
  const { server } = start({
    storage,
    ipBudget: 100000,
    queueLimit: Number(process.env.BENCH_QUEUE || 3072),
  });
  server.listen(0, '127.0.0.1', 1024, () => process.send(server.address().port));
  process.once('disconnect', () => {
    server.close();
    server.closeAllConnections();
  });
} else {
  const db = new pg.Pool({ connectionString: url });
  const workers = [],
    agents = [],
    sessions = Array.from({ length: count }, () => randomBytes(32).toString('hex'));
  const hashes = sessions.map(digest);
  const links = Array.from({ length: count }, () => randomBytes(32).toString('hex'));
  const ids = links.map(digest);
  const project = 'run-' + randomBytes(6).toString('hex');
  try {
    const storage = await postgres({ url });
    await storage.close();
    let n = Number((await db.query('SELECT COUNT(*) n FROM owners')).rows[0].n);
    if (!n) {
      await db.query(
        `INSERT INTO owners(id,name,salt,pass,recovery) SELECT 'fixture-'||i,'fixture_'||i,md5(i::text),decode(md5(i::text)||md5(i::text),'hex'),md5(i::text) FROM generate_series(1,1000000) i`,
      );
      await db.query('ANALYZE owners');
    }
    n = Number((await db.query("SELECT COUNT(*) n FROM owners WHERE id LIKE 'fixture-%'")).rows[0].n);
    if (n !== 1000000) throw Error('Unexpected benchmark fixtures');
    await db.query(
      `INSERT INTO credentials(hash,owner,kind,expires) SELECT h,'fixture-'||(i*100),'session',$2 FROM unnest($1::text[]) WITH ORDINALITY AS a(h,i)`,
      [hashes, Date.now() + 3600000],
    );
    const ports = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const child = fork(fileURLToPath(import.meta.url), ['worker']);
        workers.push(child);
        return (await once(child, 'message'))[0];
      }),
    );
    for (let i = 0; i < count; i++)
      agents.push(new http.Agent({ keepAlive: true, maxSockets: 1, maxFreeSockets: 1 }));
    await db.query(
      `INSERT INTO records(owner,project,version,created,content) SELECT 'fixture-'||(i*100),$1,$1||'-'||i,$2,repeat('x',2048) FROM generate_series(1,10000) i`,
      [project, Date.now()],
    );
    await db.query(
      `INSERT INTO relays(hash,revision,content,expires) SELECT h,'start',repeat('x',2048)||'pending',$2 FROM unnest($1::text[]) h`,
      [ids, Date.now() + 3600000],
    );
    function hit(i, write = false, op) {
      const id = 'fixture-' + (i + 1) * 100;
      const payload = JSON.stringify(
        op
          ? { op, revision: 'start', patch: [{ before: 'pending', after: 'done' }] }
          : {
              owner: id,
              action: write ? 'save_memory' : 'read_memory',
              args: write
                ? { address: project, baseVersion: project + '-' + (i + 1), content: 'x'.repeat(2048) }
                : { address: project },
            },
      );
      return new Promise((resolve) => {
        const t = performance.now();
        const finish = (status) => resolve({ status, ms: performance.now() - t });
        const req = http.request(
          {
            host: '127.0.0.1',
            port: ports[i % ports.length],
            agent: agents[i],
            method: 'POST',
            path: op ? '/r?k=' + links[i] : '/api/hub',
            headers: {
              'X-HandoffLink': '1',
              'Content-Type': 'application/json',
              Cookie: 'mhub=' + sessions[i],
            },
          },
          (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => (data += chunk));
            res.on('error', () => finish('IO'));
            res.on('end', () => {
              try {
                const value = JSON.parse(data);
                finish(
                  res.statusCode === 200 &&
                    !(op ? value.revision && value.committed === (op === 'update') : value.version)
                    ? 'invalid'
                    : res.statusCode,
                );
              } catch {
                finish('invalid');
              }
            });
          },
        );
        req.on('error', (e) => finish(e.code));
        req.setTimeout(15000, () => req.destroy());
        req.end(payload);
      });
    }

    async function phase(name, spread, writeRatio = 0, op) {
      const begin = performance.now();
      const all = [];
      for (let i = 0; i < count; i++) {
        if (spread && i % 25 === 0) {
          const gap = begin + (spread * i) / count - performance.now();
          if (gap > 0) await wait(gap);
        }
        all.push(hit(i, writeRatio && i % writeRatio === 0, op));
      }
      const results = await Promise.all(all);
      const elapsed = Math.round(performance.now() - begin);
      const stats = {};
      for (const r of results) stats[r.status] = (stats[r.status] || 0) + 1;
      const times = results
        .filter((r) => r.status === 200)
        .map((r) => r.ms)
        .sort((a, b) => a - b);
      const percentile = (q) => Math.round(times[Math.floor(times.length * q)] || 0);
      const connections = agents.filter((a) =>
        Object.values(a.freeSockets).some((xs) => xs.length),
      ).length;
      console.log(
        JSON.stringify({
          name,
          accounts: n,
          clients: count,
          connections,
          elapsed,
          successfulRps: Math.round((times.length * 1000) / elapsed),
          p50: percentile(0.5),
          p95: percentile(0.95),
          p99: percentile(0.99),
          stats,
        }),
      );
    }
    await phase('warmup', 10000);
    await phase('active-95-read-5-write', 20000, 20);
    await phase('read-burst', 0);
    await phase('diff-burst', 0, 0, 'diff');
    await phase('update-burst', 0, 0, 'update');
    console.log(
      'commits',
      (await db.query('SELECT COUNT(*) AS n FROM handoff_changes WHERE hash=ANY($1::text[])', [ids]))
        .rows[0].n,
    );
  } finally {
    for (const agent of agents) agent.destroy();
    for (const child of workers) if (child.connected) child.disconnect();
    await db.query('DELETE FROM credentials WHERE hash=ANY($1::text[])', [hashes]).catch(() => {});
    await db.query('DELETE FROM relays WHERE hash=ANY($1::text[])', [ids]).catch(() => {});
    await db.query('DELETE FROM records WHERE project=$1', [project]).catch(() => {});
    await db.end();
  }
}
