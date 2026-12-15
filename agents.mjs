import { RelayError, cursor } from './changes.mjs';
export function agentSchema(pg = false) {
  return `
CREATE TABLE IF NOT EXISTS ai_clients(
 id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
 label TEXT NOT NULL, hash TEXT UNIQUE REFERENCES credentials(hash) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS ai_owner ON ai_clients(owner);
CREATE TABLE IF NOT EXISTS ai_activity(
 seq ${pg ? 'BIGSERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT'},
 saved TEXT REFERENCES records(version) ON DELETE CASCADE,
 hash TEXT REFERENCES relays(hash) ON DELETE CASCADE,
 version TEXT NOT NULL,created BIGINT NOT NULL,operation TEXT NOT NULL,
 agent_id TEXT NOT NULL,label TEXT NOT NULL,source TEXT NOT NULL,
 CHECK ((saved IS NULL) <> (hash IS NULL))
);
CREATE INDEX IF NOT EXISTS ai_saved ON ai_activity(saved,seq);
CREATE INDEX IF NOT EXISTS ai_link ON ai_activity(hash,seq);
CREATE INDEX IF NOT EXISTS ai_by_id ON ai_activity(agent_id,seq);
`;
}
export const aiActions = ['add_ai', 'rename_ai', 'rotate_ai', 'revoke_ai'];
export const clientList =
  'SELECT a.id,a.label,c.expires FROM ai_clients a LEFT JOIN credentials c ON c.hash=a.hash AND c.owner=a.owner WHERE a.owner=? ORDER BY a.label,a.id';
export function label(value) {
  if (
    typeof value !== 'string' ||
    !/^[(（\p{L}\p{N}][\p{L}\p{N}\p{M} ._()（）-]{0,39}$/u.test(value.trim()) ||
    /^(?:mh[gasr]_|shared$|web$|(?:link-)?[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$)/i.test(value.trim())
  )
    throw new RelayError('请用 1–40 个字母、汉字、数字或常见分隔符命名，不要填入凭据。');
  return value.trim();
}
export function identity(actor) {
  if (actor.ai_id) return { id: actor.ai_id, name: actor.ai_label, source: 'key' };
  if (actor.kind === 'session') return { id: 'web', name: '网页操作', source: 'web' };
  return { id: 'shared', name: '共用 Key', source: 'shared' };
}
export function linkAgent(input) {
  if (input === undefined) return null;
  if (
    !input ||
    typeof input.id !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.id) ||
    Object.keys(input).some((k) => !['id', 'name'].includes(k))
  )
    throw new RelayError('请提供当前 AI 自己的 UUID 和显示名。');
  return { id: 'link-' + input.id.toLowerCase(), name: label(input.name), source: 'link' };
}
export const insertActivity =
  'INSERT INTO ai_activity(saved,hash,version,created,operation,agent_id,label,source) VALUES(?,?,?,?,?,?,?,?)';
export function event(actor, action, row, time) {
  if (!row?.version || row.version === 'new') return;
  if (
    ![
      'read_memory',
      'preview_backup',
      'sync_task',
      'save_memory',
      'backup_memory',
      'restore_backup',
    ].includes(action)
  )
    return;
  if (actor.kind === 'session' && ['read_memory', 'preview_backup'].includes(action)) return;
  const ai = identity(actor);
  return [
    row.version,
    null,
    row.version,
    time,
    row.committed === false ? 'unchanged' : action,
    ai.id,
    ai.name,
    ai.source,
  ];
}
export function activityQuery(owner, project, args, hash) {
  const filter = args.agent;
  let statement =
    'SELECT a.seq,a.version,a.created,a.operation,a.agent_id,a.label,a.source FROM ai_activity a ';
  const values = hash ? [hash] : [owner, project];
  statement += hash
    ? 'WHERE a.hash=? '
    : 'JOIN records r ON r.version=a.saved WHERE r.owner=? AND r.project=? ';
  if (filter !== undefined && filter !== '') {
    if (typeof filter !== 'string' || filter.length > 64) throw new RelayError('AI 名称或 ID 无效。');
    if (
      /^(?:link-)?[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(filter) ||
      filter === 'shared' ||
      filter === 'web'
    ) {
      statement += 'AND a.agent_id=? ';
      values.push(filter.toLowerCase());
    } else {
      statement += 'AND a.label=? ';
      values.push(filter);
    }
  }
  values.push(cursor(args.before));
  return [statement + 'AND a.seq<? ORDER BY a.seq DESC LIMIT 20', ...values];
}
export function activities(rows) {
  return rows.map((r) => ({
    seq: Number(r.seq),
    version: r.version,
    created: Number(r.created),
    operation: r.operation,
    agent: { id: r.agent_id, name: r.label, source: r.source },
  }));
}
export const latestAuthor =
  "SELECT agent_id,label,source FROM ai_activity WHERE saved=? AND operation IN ('save_memory','sync_task','backup_memory','restore_backup','update') ORDER BY seq DESC LIMIT 1";
export function author(row) {
  return row ? { id: row.agent_id, name: row.label, source: row.source } : undefined;
}
