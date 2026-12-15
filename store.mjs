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
import { cursor, renderLog, savedLogSQL } from './changes.mjs';
import { relay } from './relay.mjs';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash, timingSafeEqual, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const defaultDataDir = fileURLToPath(new URL('./data/', import.meta.url));

const hashPassword = promisify(scrypt);
export const random = () => randomBytes(32).toString('base64url');
export const digest = (v) => createHash('sha256').update(v).digest('hex');
const day = 86400000;
export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(cond, msg, status) {
  if (!cond) throw new Problem(msg, status);
}
export async function derive(password, salt) {
  check(
    typeof password === 'string' && password.length >= 12 && password.length <= 256,
    '密码需为 12 至 256 个字符。',
  );
  return hashPassword(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 });
}
export const logSchema =
  agentSchema() +
  `
CREATE TABLE IF NOT EXISTS handoff_changes(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,hash TEXT REFERENCES relays(hash) ON DELETE CASCADE,
 saved TEXT REFERENCES records(version) ON DELETE CASCADE,version TEXT NOT NULL UNIQUE,parent TEXT,created INTEGER NOT NULL,delta TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS link_log ON handoff_changes(hash,seq);
CREATE INDEX IF NOT EXISTS saved_log ON handoff_changes(saved,seq);`;
export const schema = `
${usageSchema}
CREATE TABLE IF NOT EXISTS hub_release(
 id INTEGER PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 1,due BIGINT NOT NULL DEFAULT 0,lease BIGINT NOT NULL DEFAULT 0,
 checked_at BIGINT NOT NULL DEFAULT 0,latest TEXT,failed INTEGER NOT NULL DEFAULT 0
);
INSERT INTO hub_release(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS owners(
 id TEXT PRIMARY KEY, name TEXT UNIQUE, salt TEXT, pass BLOB, recovery TEXT, expires INTEGER,
 CHECK ((name IS NULL AND expires IS NOT NULL) OR (name IS NOT NULL AND expires IS NULL))
);
CREATE INDEX IF NOT EXISTS expiry ON owners(expires);
CREATE TABLE IF NOT EXISTS credentials(
 hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS creds_owner ON credentials(owner);
CREATE INDEX IF NOT EXISTS creds_expiry ON credentials(expires);
CREATE TABLE IF NOT EXISTS records(
 seq INTEGER PRIMARY KEY,owner TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
 project TEXT NOT NULL,version TEXT NOT NULL UNIQUE,created INTEGER NOT NULL,content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS latest ON records(owner,project,seq);
`;
export function library({ dir, ttl = 30 * day, now = Date.now }) {
  check(Number.isSafeInteger(ttl) && ttl > 0 && ttl <= 30 * day, '访客有效期应大于零且不超过 30 天。');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'memory.sqlite');
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL;' +
      schema +
      'CREATE TABLE IF NOT EXISTS relays(hash TEXT PRIMARY KEY, content TEXT NOT NULL, revision TEXT NOT NULL, expires INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS relay_expiry ON relays(expires);' +
      logSchema,
  );
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const sql = (q) => db.prepare(q);
  const adapter = {
    target: 'records',
    prepare(text) {
      return {
        bind(...args) {
          const stmt = sql(text);
          return {
            first: () => stmt.get(...args),
            run: () =>
              stmt.columns().length ? { results: stmt.all(...args) } : { meta: stmt.run(...args) },
          };
        },
      };
    },
    batch: (queries) => tx(() => queries.map((q) => q.run())),
  };
  function clean() {
    sql('DELETE FROM relays WHERE expires<=?').run(now());
    sql('DELETE FROM owners WHERE expires<=?').run(now());
    sql('DELETE FROM credentials WHERE expires<=?').run(now());
  }
  clean();
  function credential(owner, kind, expires) {
    const token = { guest: 'mhg_', session: 'mhs_', api: 'mha_', agent: 'mha_' }[kind] + random();
    sql('INSERT INTO credentials VALUES(?,?,?,?)').run(digest(token), owner, kind, expires);
    return token;
  }
  function identify(token, mode = 'session') {
    if (!token || typeof token !== 'string' || token.length > 100) return null;
    const actor =
      sql(`SELECT o.id,o.name,o.expires,c.kind,c.expires AS validUntil,i.id AS ai_id,i.label AS ai_label FROM credentials c
      JOIN owners o ON o.id=c.owner LEFT JOIN ai_clients i ON i.hash=c.hash AND i.owner=c.owner WHERE c.hash=? AND c.expires>? AND (o.expires IS NULL OR o.expires>?)`).get(
        digest(token),
        now(),
        now(),
      );
    return actor &&
      (actor.kind !== 'agent' || actor.ai_id) &&
      (mode === 'session' ? actor.kind === 'session' : actor.kind !== 'session')
      ? actor
      : null;
  }
  function session(id, expires = now() + 30 * day) {
    return { cookie: credential(id, 'session', expires), until: expires };
  }
  function guest() {
    return tx(() => {
      const id = randomUUID(),
        expires = now() + ttl;
      sql('INSERT INTO owners(id,expires) VALUES(?,?)').run(id, expires);
      return { ...session(id, expires), key: credential(id, 'guest', expires), expires };
    });
  }
  function enter(key) {
    const actor = identify(key, 'key');
    check(actor?.kind === 'guest', '访客 Key 无效或已过期。', 401);
    return tx(() => {
      renew(actor);
      return session(actor.id, actor.expires);
    });
  }
  function moveGuest(from, to) {
    const taken = new Set(
      sql('SELECT DISTINCT project FROM records WHERE owner=?')
        .all(to)
        .map((r) => r.project),
    );
    const names = [];
    for (const { project } of sql(
      'SELECT DISTINCT project FROM records WHERE owner=? ORDER BY project',
    ).all(from)) {
      let dest = project,
        n = 0;
      while (taken.has(dest)) dest = project.slice(0, 32) + '-guest-' + ++n;
      taken.add(dest);
      sql('UPDATE records SET owner=?,project=? WHERE owner=? AND project=?').run(
        to,
        dest,
        from,
        project,
      );
      names.push({ from: project, to: dest });
    }
    sql('UPDATE ai_clients SET owner=?,hash=NULL WHERE owner=?').run(to, from);
    sql('DELETE FROM owners WHERE id=? AND name IS NULL').run(from);
    return names;
  }
  async function account(action, args, token) {
    const name = String(args.name || '')
      .trim()
      .toLowerCase();
    check(
      /^[a-z0-9][a-z0-9_-]{2,31}$/.test(name),
      '用户名为 3 至 32 个英文字符、数字、短横线或下划线。',
    );
    const row = sql('SELECT * FROM owners WHERE name=?').get(name);
    const salt = action === 'login' && row ? row.salt : random();
    const pass = await derive(args.password, salt);
    return tx(() => {
      const existing = sql('SELECT * FROM owners WHERE name=?').get(name);
      const recovery = 'mhr_' + random();
      let id;
      if (action === 'register') {
        check(!existing, '该用户名已被使用。', 409);
        id = randomUUID();
        sql('INSERT INTO owners(id,name,salt,pass,recovery) VALUES(?,?,?,?,?)').run(
          id,
          name,
          salt,
          pass,
          digest(recovery),
        );
      } else if (action === 'recover') {
        check(
          existing && typeof args.code === 'string' && existing.recovery === digest(args.code),
          '用户名或恢复码错误。',
          401,
        );
        id = existing.id;
        sql('UPDATE owners SET salt=?,pass=?,recovery=? WHERE id=?').run(
          salt,
          pass,
          digest(recovery),
          id,
        );
        sql('DELETE FROM credentials WHERE owner=?').run(id);
      } else {
        check(existing && timingSafeEqual(existing.pass, pass), '用户名或密码错误。', 401);
        id = existing.id;
      }
      let moved = [];
      if (args.claim === true) {
        const prior = identify(token);
        check(prior?.expires && prior.id === args.guestId, '临时库已过期或会话已变化，未转入。', 409);
        moved = moveGuest(prior.id, id);
      }
      return { ...session(id), recovery: action === 'login' ? undefined : recovery, moved };
    });
  }
  function manage(action, args, token) {
    const owner = identify(token);
    check(owner, '登录已过期。', 401);
    if (action === 'logout') {
      sql('DELETE FROM credentials WHERE hash=?').run(digest(token));
      return {};
    }
    check(owner.id === args.owner, '会话已更换，请刷新。', 409);
    if (action === 'destroyGuest') {
      check(owner.expires, '仅临时库支持此操作。');
      sql('DELETE FROM owners WHERE id=?').run(owner.id);
      return {};
    }
    if (aiActions.includes(action))
      return tx(() => {
        const account = owner.id;
        let id = args.aiId;
        if (action === 'add_ai') {
          id = randomUUID();
          sql('INSERT INTO ai_clients(id,owner,label) VALUES(?,?,?)').run(id, account, label(args.name));
        } else {
          check(
            typeof id === 'string' &&
              sql('SELECT id FROM ai_clients WHERE id=? AND owner=?').get(id, account),
            '找不到该 AI。',
            404,
          );
          if (action === 'rename_ai') {
            sql('UPDATE ai_clients SET label=? WHERE id=? AND owner=?').run(
              label(args.name),
              id,
              account,
            );
            return { aiId: id };
          }
          sql(
            "DELETE FROM credentials WHERE owner=? AND kind='agent' AND hash=(SELECT hash FROM ai_clients WHERE id=? AND owner=?)",
          ).run(account, id, account);
          if (action === 'revoke_ai') return { aiId: id };
        }
        const expires = owner.expires ?? now() + 90 * day;
        const key = credential(account, 'agent', expires);
        sql('UPDATE ai_clients SET hash=? WHERE id=? AND owner=?').run(digest(key), id, account);
        return { key, expires, aiId: id };
      });
    check(owner.name, '请先登录个人账号。', 403);
    return tx(() => {
      sql("DELETE FROM credentials WHERE owner=? AND kind='api'").run(owner.id);
      if (action === 'revoke') return {};
      const expires = now() + 90 * day;
      return { key: credential(owner.id, 'api', expires), expires };
    });
  }
  function renew(actor) {
    if (!actor.expires) return;
    const end = Math.max(actor.expires, now() + ttl);
    check(
      sql('UPDATE owners SET expires=MAX(expires,?) WHERE id=? AND expires>?').run(end, actor.id, now())
        .changes,
      '临时库已失效。',
      401,
    );
    sql('UPDATE credentials SET expires=MAX(expires,?) WHERE owner=? AND expires>?').run(
      end,
      actor.id,
      now(),
    );
    actor.expires = actor.validUntil = end;
  }
  function use(actor, action, args = {}) {
    return tx(() => {
      const result = execute(actor, action, args);
      const log = event(actor, action, result, now());
      if (log) sql(insertActivity).run(...log);
      if (['read_memory', 'preview_backup'].includes(action) && result.version !== 'new')
        result.lastAuthor = author(sql(latestAuthor).get(result.version));
      renew(actor);
      return {
        ...result,
        agent: identity(actor),
        expiresAt: actor.expires,
        ...(actor.expires ? { message: '临时保存至 ' + new Date(actor.expires).toISOString() } : {}),
      };
    });
  }
  function execute(actor, action, args = {}) {
    check(actor && actor.validUntil > now(), '登录或 API Key 已失效。', 401);
    const owner = actor.id;
    const offset = args.offset ?? 0;
    check(Number.isSafeInteger(offset) && offset >= 0, '分页参数错误。');
    if (action === 'list_projects')
      return {
        projects: sql(
          'SELECT project FROM records WHERE owner=? GROUP BY project ORDER BY MAX(seq) DESC LIMIT 100 OFFSET ?',
        )
          .all(owner, offset)
          .map((p) => p.project),
      };
    const key = String(args.address || '').replace(/^relay:\/\/project\//, '');
    check(/^[a-z0-9][a-z0-9_-]{0,47}$/.test(key), '项目名应以小写英文或数字开头，最长 48 个字符。');
    const address = 'relay://project/' + key;
    const current = () =>
      sql(
        'SELECT version,content,created FROM records WHERE owner=? AND project=? ORDER BY seq DESC LIMIT 1',
      ).get(owner, key) || { version: 'new', content: '', created: 0 };
    function preview() {
      check(typeof args.backupId === 'string', '请选择一个版本。');
      const row = sql(
        'SELECT version,content,created FROM records WHERE owner=? AND project=? AND version=?',
      ).get(owner, key, args.backupId);
      check(row, '未找到此版本。', 404);
      return row;
    }
    if (action === 'task_activity') {
      const [statement, ...values] = activityQuery(owner, key, args);
      return { activity: activities(sql(statement).all(...values)) };
    }
    if (action === 'task_history')
      return { history: renderLog(sql(savedLogSQL).all(owner, key, cursor(args.before))) };
    if (action === 'read_memory') return { address, ...current() };
    if (action === 'preview_backup') return { address, ...preview() };
    if (action === 'list_backups')
      return {
        address,
        backups: sql(
          'SELECT version AS backupId,created,substr(content,1,72) AS excerpt FROM records WHERE owner=? AND project=? ORDER BY seq DESC LIMIT 40 OFFSET ?',
        ).all(owner, key, offset),
      };
    {
      const prev = current();
      if (action !== 'backup_memory')
        check(prev.version === args.baseVersion, '版本已变更，请重新读取后合并。', 409);
      if (action === 'delete_project') {
        check(actor.kind === 'session', '删除项目需要网页登录。', 403);
        sql('DELETE FROM records WHERE owner=? AND project=?').run(owner, key);
        return { removed: key };
      }
      check(
        ['sync_task', 'save_memory', 'backup_memory', 'restore_backup'].includes(action),
        '不支持此操作。',
      );
      const update = action === 'sync_task' ? taskDiff(prev, args) : null;
      if (update && !update.changed)
        return { address, version: prev.version, created: prev.created, committed: false };
      const content = update
        ? update.content
        : action === 'backup_memory'
          ? prev.content
          : action === 'restore_backup'
            ? preview().content
            : args.content;
      check(
        typeof content === 'string' && content.trim() && Buffer.byteLength(content) <= 65536,
        '请写入非空内容，最多 64 KiB。',
      );
      if (actor.expires) {
        const usage = sql(
          'SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(content AS BLOB))),0) AS bytes FROM records WHERE owner=?',
        ).get(owner);
        check(
          usage.n < 100 && usage.bytes + Buffer.byteLength(content) <= 1048576,
          '临时库已满，请转入账号。',
          413,
        );
      }
      const version = randomUUID(),
        created = now();
      sql('INSERT INTO records(owner,project,version,created,content) VALUES(?,?,?,?,?)').run(
        owner,
        key,
        version,
        created,
        content,
      );
      if (update) {
        sql('INSERT INTO handoff_changes(saved,version,parent,created,delta) VALUES(?,?,?,?,?)').run(
          version,
          version,
          prev.version === 'new' ? null : prev.version,
          created,
          JSON.stringify({ ...update.delta, agent: identity(actor) }),
        );
      }
      return { address, version, created, backupId: version, ...(update ? { committed: true } : {}) };
    }
  }
  return {
    agents: async (id) =>
      sql(clientList)
        .all(id)
        .map((r) => ({ ...r, expires: r.expires ? Number(r.expires) : null })),
    recordUsage: (...args) => recordUsage(adapter, ...args),
    daily: async (statement, ...args) =>
      adapter
        .prepare(statement)
        .bind(...args)
        .run().results,
    releaseQuery: (statement, ...args) =>
      adapter
        .prepare(statement)
        .bind(...args)
        .first(),
    relay: (body, actor, allow) => relay(adapter, body, actor?.name ? actor.id : null, now, allow),
    db,
    forget: (token) => sql("DELETE FROM credentials WHERE hash=? AND kind='session'").run(digest(token)),
    close: () => db.close(),
    clean,
    identify,
    guest,
    enter,
    account,
    manage,
    use,
    ttl,
  };
}
