import { usageSchema, recordUsage } from './usage.mjs';
import {
  agentSchema,
  aiActions,
  label,
  identity,
  clientList,
  event,
  insertActivity,
  latestAuthor,
  author,
  activities,
  activityQuery,
} from './agents.mjs';
import { taskDiff } from './relay.mjs';
import pg from 'pg';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { derive, digest, random, check, Problem } from './store.mjs';
import { relay, windowMs } from './relay.mjs';
import { renderLog, savedLogSQL, cursor, validateText } from './changes.mjs';

const day = 86400000;
const schema = `
${usageSchema}
CREATE TABLE IF NOT EXISTS hub_release(
 id INTEGER PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 1,due BIGINT NOT NULL DEFAULT 0,lease BIGINT NOT NULL DEFAULT 0,
 checked_at BIGINT NOT NULL DEFAULT 0,latest TEXT,failed INTEGER NOT NULL DEFAULT 0
);
INSERT INTO hub_release(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS owners(
 id text PRIMARY KEY,name text UNIQUE,salt text,pass bytea,recovery text,expires bigint,
 CHECK ((name IS NULL AND expires IS NOT NULL) OR (name IS NOT NULL AND expires IS NULL)));
CREATE INDEX IF NOT EXISTS expiry ON owners(expires) WHERE expires IS NOT NULL;
CREATE TABLE IF NOT EXISTS credentials(
 hash text PRIMARY KEY,owner text NOT NULL REFERENCES owners(id) ON DELETE CASCADE,kind text NOT NULL,expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS creds_owner ON credentials(owner);
CREATE INDEX IF NOT EXISTS creds_expiry ON credentials(expires);
CREATE UNIQUE INDEX IF NOT EXISTS personal_key ON credentials(owner) WHERE kind='api';
CREATE TABLE IF NOT EXISTS records(
 seq bigserial PRIMARY KEY,owner text NOT NULL REFERENCES owners(id) ON DELETE CASCADE,project text NOT NULL,
 version text NOT NULL UNIQUE,created bigint NOT NULL,content text NOT NULL);
CREATE INDEX IF NOT EXISTS latest ON records(owner,project,seq);
CREATE TABLE IF NOT EXISTS relays(hash text PRIMARY KEY,content text NOT NULL,revision text NOT NULL,expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS relay_expiry ON relays(expires);
CREATE TABLE IF NOT EXISTS handoff_changes(
 seq bigserial PRIMARY KEY,hash text REFERENCES relays(hash) ON DELETE CASCADE,
 saved text REFERENCES records(version) ON DELETE CASCADE, version text UNIQUE NOT NULL,parent text,
 created bigint NOT NULL,delta text NOT NULL, CHECK ((hash IS NULL) <> (saved IS NULL)));
CREATE INDEX IF NOT EXISTS link_log ON handoff_changes(hash,seq) WHERE hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS saved_log ON handoff_changes(saved,seq) WHERE saved IS NOT NULL;
CREATE TABLE IF NOT EXISTS login_limits(bucket text PRIMARY KEY,hits int NOT NULL,expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS limit_expiry ON login_limits(expires);
`;
function sql(source) {
  let n = 0;
  return source.replaceAll('MAX(expires,', 'GREATEST(expires,').replaceAll('?', () => '$' + ++n);
}
export async function postgres({
  url,
  ttl = windowMs,
  now = Date.now,
  size = Number(process.env.PG_POOL_SIZE || 12),
  migrate = true,
}) {
  check(Number.isInteger(size) && size > 0 && size <= 200, 'Invalid PG_POOL_SIZE');
  check(Number.isSafeInteger(ttl) && ttl > 0 && ttl <= windowMs, 'Invalid guest TTL');
  const pool = new pg.Pool({
    connectionString: url,
    max: size,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: 6000,
    idle_in_transaction_session_timeout: 8000,
    application_name: 'handofflink',
  });
  pool.on('error', (e) => console.error('PostgreSQL connection', e.code));
  const one = async (c, s, ...a) => (await c.query(sql(s), a)).rows[0];
  async function tx(fn) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const result = await fn(c);
      await c.query('COMMIT');
      return result;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  if (migrate)
    await tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(710630012)');
      await c.query(schema + agentSchema(true));
    });
  const adapter = {
    target: 'records',
    prepare: (s) => ({
      bind: (...a) => ({
        first: () => one(pool, s, ...a),
        async run(c) {
          const r = await c.query(sql(s), a);
          return { results: r.rows, meta: { changes: r.rowCount } };
        },
      }),
    }),
    batch: async (queries) => {
      if (queries.length === 1) return [await queries[0].run(pool)];
      return tx(async (c) => {
        const out = [];
        for (const query of queries) out.push(await query.run(c));
        return out;
      });
    },
  };
  async function clean() {
    for (const [table, pk] of [
      ['relays', 'hash'],
      ['credentials', 'hash'],
      ['owners', 'id'],
      ['login_limits', 'bucket'],
    ]) {
      await pool.query(
        `DELETE FROM ` +
          table +
          ` WHERE ` +
          pk +
          ` IN (SELECT ` +
          pk +
          ` FROM ` +
          table +
          ` WHERE expires<=$1 ORDER BY expires LIMIT 500 FOR UPDATE SKIP LOCKED)`,
        [now()],
      );
    }
  }
  async function credential(c, id, kind, expires) {
    const token = { guest: 'mhg_', session: 'mhs_', api: 'mha_', agent: 'mha_' }[kind] + random();
    await c.query('INSERT INTO credentials VALUES($1,$2,$3,$4)', [digest(token), id, kind, expires]);
    return token;
  }
  async function session(c, id, until = now() + windowMs) {
    return { cookie: await credential(c, id, 'session', until), until };
  }
  async function identify(token, mode = 'session', c = pool, lock = false) {
    if (typeof token !== 'string' || !token || token.length > 100) return null;
    const r = await one(
      c,
      `SELECT o.id,o.name,o.expires,k.kind,k.expires AS until,i.id AS ai_id,i.label AS ai_label
     FROM credentials k JOIN owners o ON o.id=k.owner LEFT JOIN ai_clients i ON i.hash=k.hash AND i.owner=k.owner WHERE k.hash=? AND k.expires>? AND (o.expires IS NULL OR o.expires>?)` +
        (lock ? ' FOR UPDATE OF o' : ''),
      digest(token),
      now(),
      now(),
    );
    if (!r || (r.kind === 'agent' && !r.ai_id) || (mode === 'session') !== (r.kind === 'session'))
      return null;
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      ai_id: r.ai_id,
      ai_label: r.ai_label,
      expires: r.expires ? Number(r.expires) : null,
      validUntil: Number(r.until),
    };
  }
  async function renew(c, actor) {
    if (!actor.expires) return;
    const end = now() + ttl;
    const row = await one(
      c,
      'UPDATE owners SET expires=GREATEST(expires,?) WHERE id=? AND expires>? RETURNING expires',
      end,
      actor.id,
      now(),
    );
    check(row, '临时库已失效。', 401);
    await c.query('UPDATE credentials SET expires=GREATEST(expires,$1) WHERE owner=$2 AND expires>$3', [
      end,
      actor.id,
      now(),
    ]);
    actor.expires = actor.validUntil = Number(row.expires);
  }
  const guest = () =>
    tx(async (c) => {
      const id = randomUUID(),
        expires = now() + ttl;
      await c.query('INSERT INTO owners(id,expires) VALUES($1,$2)', [id, expires]);
      return {
        ...(await session(c, id, expires)),
        key: await credential(c, id, 'guest', expires),
        expires,
      };
    });
  const enter = (key) =>
    tx(async (c) => {
      const actor = await identify(key, 'key', c, true);
      check(actor?.kind === 'guest', '访客 Key 无效或已过期。', 401);
      await renew(c, actor);
      return session(c, actor.id, actor.expires);
    });
  async function account(action, args, token) {
    const name = String(args.name || '')
      .trim()
      .toLowerCase();
    check(
      /^[a-z0-9][a-z0-9_-]{2,31}$/.test(name),
      '用户名为 3 至 32 个英文字符、数字、短横线或下划线。',
    );
    // Share the per-account budget across replicas. Never hold a connection while deriving the password.
    const hits = await one(
      pool,
      `INSERT INTO login_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET
    hits=CASE WHEN login_limits.expires<=? THEN 1 ELSE login_limits.hits+1 END,
    expires=CASE WHEN login_limits.expires<=? THEN EXCLUDED.expires ELSE login_limits.expires END RETURNING hits`,
      digest(name),
      now() + 60000,
      now(),
      now(),
    );
    check(hits.hits <= 20, '请稍后再试。', 429);
    const salt =
      (action === 'login'
        ? (await one(pool, 'SELECT salt FROM owners WHERE name=?', name))?.salt
        : null) || random();
    const pass = await derive(args.password, salt);
    return tx(async (c) => {
      const recovery = 'mhr_' + random();
      let id;
      if (action === 'register') {
        id = randomUUID();
        check(
          await one(
            c,
            'INSERT INTO owners(id,name,salt,pass,recovery) VALUES(?,?,?,?,?) ON CONFLICT(name) DO NOTHING RETURNING id',
            id,
            name,
            salt,
            pass,
            digest(recovery),
          ),
          '该用户名已被使用。',
          409,
        );
      } else {
        const existing = await one(
          c,
          'SELECT id,salt,pass,recovery FROM owners WHERE name=? FOR UPDATE',
          name,
        );
        if (action === 'recover') {
          check(
            existing && typeof args.code === 'string' && existing.recovery === digest(args.code),
            '用户名或恢复码错误。',
            401,
          );
          await c.query('UPDATE owners SET salt=$1,pass=$2,recovery=$3 WHERE id=$4', [
            salt,
            pass,
            digest(recovery),
            existing.id,
          ]);
          await c.query('DELETE FROM credentials WHERE owner=$1', [existing.id]);
        } else
          check(
            existing && existing.salt === salt && timingSafeEqual(existing.pass, pass),
            '用户名或密码错误。',
            401,
          );
        id = existing.id;
      }
      const moved = [];
      if (args.claim === true) {
        const from = await identify(token, 'session', c, true);
        check(from?.expires && from.id === args.guestId, '临时库已过期或会话已变化。', 409);
        for (const { project } of (
          await c.query('SELECT DISTINCT project FROM records WHERE owner=$1', [from.id])
        ).rows) {
          let dest = project,
            n = 0;
          while (await one(c, 'SELECT 1 FROM records WHERE owner=? AND project=? LIMIT 1', id, dest))
            dest = project.slice(0, 32) + '-guest-' + ++n;
          await c.query('UPDATE records SET owner=$1,project=$2 WHERE owner=$3 AND project=$4', [
            id,
            dest,
            from.id,
            project,
          ]);
          moved.push({ from: project, to: dest });
        }
        await c.query('UPDATE ai_clients SET owner=$1,hash=NULL WHERE owner=$2', [id, from.id]);
        await c.query('DELETE FROM owners WHERE id=$1', [from.id]);
      }
      return { ...(await session(c, id)), moved, recovery: action === 'login' ? undefined : recovery };
    });
  }
  const forget = (token) =>
    pool.query("DELETE FROM credentials WHERE hash=$1 AND kind='session'", [digest(token)]);
  const manage = (action, args, token) =>
    tx(async (c) => {
      const a = await identify(token, 'session', c, true);
      check(a, '登录已过期。', 401);
      if (action === 'logout') {
        await c.query('DELETE FROM credentials WHERE hash=$1', [digest(token)]);
        return {};
      }
      check(a.id === args.owner, '会话已更换。', 409);
      if (action === 'destroyGuest') {
        check(a.expires, '仅临时库支持此操作。');
        await c.query('DELETE FROM owners WHERE id=$1', [a.id]);
        return {};
      }
      if (aiActions.includes(action)) {
        const account = a.id;
        let id = args.aiId;
        if (action === 'add_ai') {
          id = randomUUID();
          await c.query(sql('INSERT INTO ai_clients(id,owner,label) VALUES(?,?,?)'), [
            id,
            account,
            label(args.name),
          ]);
        } else {
          check(
            typeof id === 'string' &&
              (await one(c, 'SELECT id FROM ai_clients WHERE id=? AND owner=?', id, account)),
            '找不到该 AI。',
            404,
          );
          if (action === 'rename_ai') {
            await c.query(sql('UPDATE ai_clients SET label=? WHERE id=? AND owner=?'), [
              label(args.name),
              id,
              account,
            ]);
            return { aiId: id };
          }
          await c.query(
            sql(
              "DELETE FROM credentials WHERE owner=? AND kind='agent' AND hash=(SELECT hash FROM ai_clients WHERE id=? AND owner=?)",
            ),
            [account, id, account],
          );
          if (action === 'revoke_ai') return { aiId: id };
        }
        const expires = a.expires ?? now() + 90 * day;
        const key = await credential(c, account, 'agent', expires);
        await c.query(sql('UPDATE ai_clients SET hash=? WHERE id=? AND owner=?'), [
          digest(key),
          id,
          account,
        ]);
        return { key, expires, aiId: id };
      }
      check(a.name, '请先登录个人账号。', 403);
      await c.query("DELETE FROM credentials WHERE owner=$1 AND kind='api'", [a.id]);
      if (action === 'revoke') return {};
      const expires = now() + 90 * day;
      return { key: await credential(c, a.id, 'api', expires), expires };
    });
  async function use(a, action, args = {}) {
    check(a && a.validUntil > now(), '登录或 API Key 已失效。', 401);
    const owner = a.id,
      offset = args.offset ?? 0;
    check(Number.isSafeInteger(offset) && offset >= 0, '分页参数错误。');
    const key = String(args.address || '').replace(/^relay:\/\/project\//, '');
    if (action !== 'list_projects') check(/^[a-z0-9][a-z0-9_-]{0,47}$/.test(key), '项目名不正确。');
    const address = 'relay://project/' + key;
    const readOnly = [
      'read_memory',
      'preview_backup',
      'list_projects',
      'list_backups',
      'task_history',
      'task_activity',
    ].includes(action);
    async function execute(c) {
      if (!readOnly || a.expires) {
        check(await one(c, 'SELECT id FROM owners WHERE id=? FOR UPDATE', owner), '请重新登录。', 401);
      }
      if (action === 'list_projects')
        return {
          projects: (
            await c.query(
              'SELECT project FROM records WHERE owner=$1 GROUP BY project ORDER BY MAX(seq) DESC LIMIT 100 OFFSET $2',
              [owner, offset],
            )
          ).rows.map((r) => r.project),
        };
      if (action === 'task_activity') {
        const [statement, ...values] = activityQuery(owner, key, args);
        return { activity: activities((await c.query(sql(statement), values)).rows) };
      }
      if (action === 'task_history')
        return {
          history: renderLog((await c.query(sql(savedLogSQL), [owner, key, cursor(args.before)])).rows),
        };
      if (action === 'list_backups')
        return {
          address,
          backups: (
            await c.query(
              'SELECT version AS "backupId",created::float8,substr(content,1,72) AS excerpt FROM records WHERE owner=$1 AND project=$2 ORDER BY seq DESC LIMIT 40 OFFSET $3',
              [owner, key, offset],
            )
          ).rows,
        };
      async function preview() {
        const row = await one(
          c,
          'SELECT content,version,created::float8 FROM records WHERE owner=? AND project=? AND version=?',
          owner,
          key,
          args.backupId,
        );
        check(row, '未找到此版本。', 404);
        return row;
      }
      if (action === 'preview_backup') return { address, ...(await preview()) };
      const prev = (await one(
        c,
        'SELECT version,created::float8,content FROM records WHERE owner=? AND project=? ORDER BY seq DESC LIMIT 1',
        owner,
        key,
      )) || { version: 'new', content: '', created: 0 };
      if (action === 'read_memory') return { address, ...prev };
      if (action !== 'backup_memory')
        check(args.baseVersion === prev.version, '版本已变更，请重新合并。', 409);
      if (action === 'delete_project') {
        check(a.kind === 'session', '删除项目需要网页登录。', 403);
        await c.query('DELETE FROM records WHERE owner=$1 AND project=$2', [owner, key]);
        return { removed: key };
      }
      check(
        ['sync_task', 'save_memory', 'restore_backup', 'backup_memory'].includes(action),
        '未知操作。',
      );
      const update = action === 'sync_task' ? taskDiff(prev, args) : null;
      if (update && !update.changed)
        return { address, version: prev.version, created: prev.created, committed: false };
      const content = update
        ? update.content
        : action === 'backup_memory'
          ? prev.content
          : action === 'restore_backup'
            ? (await preview()).content
            : args.content;
      validateText(content);
      if (a.expires) {
        const usage = await one(
          c,
          'SELECT COUNT(*) AS n,COALESCE(SUM(octet_length(content)),0) AS bytes FROM records WHERE owner=?',
          owner,
        );
        check(
          +usage.n < 100 && +usage.bytes + Buffer.byteLength(content) <= 1048576,
          '请转入个人库。',
          413,
        );
      }
      const version = randomUUID(),
        created = now();
      await c.query(
        'INSERT INTO records(owner,project,version,created,content) VALUES($1,$2,$3,$4,$5)',
        [owner, key, version, created, content],
      );
      if (update) {
        await c.query(
          sql('INSERT INTO handoff_changes(saved,version,parent,created,delta) VALUES(?,?,?,?,?)'),
          [
            version,
            version,
            prev.version === 'new' ? null : prev.version,
            created,
            JSON.stringify({ ...update.delta, agent: identity(a) }),
          ],
        );
      }
      return { address, version, created, backupId: version, ...(update ? { committed: true } : {}) };
    }
    const result =
      readOnly &&
      !a.expires &&
      !(a.kind !== 'session' && ['read_memory', 'preview_backup'].includes(action))
        ? await execute(pool)
        : await tx(async (c) => {
            const value = await execute(c);
            const log = event(a, action, value, now());
            if (log) await c.query(sql(insertActivity), [...log]);
            if (['read_memory', 'preview_backup'].includes(action) && value.version !== 'new')
              value.lastAuthor = author(await one(c, latestAuthor, value.version));
            await renew(c, a);
            return value;
          });
    return {
      ...result,
      agent: identity(a),
      expiresAt: a.expires,
      ...(a.expires ? { message: '临时保存至 ' + new Date(a.expires).toISOString() } : {}),
    };
  }
  return {
    identify,
    account,
    manage,
    guest,
    enter,
    use,
    forget,
    clean,
    ttl,
    agents: async (id) =>
      (await pool.query(sql(clientList), [id])).rows.map((r) => ({
        ...r,
        expires: r.expires ? Number(r.expires) : null,
      })),
    recordUsage: (...args) => recordUsage(adapter, ...args),
    daily: async (statement, ...args) =>
      (await adapter.batch([adapter.prepare(statement).bind(...args)]))[0].results,
    releaseQuery: (statement, ...args) =>
      adapter
        .prepare(statement)
        .bind(...args)
        .first(),
    relay: (body, actor, allow) => relay(adapter, body, actor?.name ? actor.id : null, now, allow),
    healthy: () => pool.query('SELECT 1'),
    close: () => pool.end(),
    queued: () => pool.waitingCount,
  };
}
