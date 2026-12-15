import { linkAgent, activities, activityQuery } from './agents.mjs';
import { emptySeal, unpack, isSealed, prefix } from './handoff.mjs';
import { RelayError, edit, difference, validateText, renderLog, cursor, bytes } from './changes.mjs';
export { RelayError };
export const windowMs = 30 * 86400000;
const hex = (a) => Array.from(a, (n) => n.toString(16).padStart(2, '0')).join('');
const conflict = () => new RelayError('版本发生变化，请重新读取并比较。', 409);
const gone = () => new RelayError('链接无效、已过期或已转入账号。请核对完整链接。', 410);
const filled = (c) => !!c && c !== emptySeal;
function diff(old, b) {
  const keys = ['content', 'patch', 'envelope', 'encryptedPatch'].filter((k) => Object.hasOwn(b, k));
  if (
    keys.length !== 1 ||
    Object.keys(b).some((k) => !['action', 'token', 'revision', ...keys].includes(k))
  )
    throw new RelayError('请只提交一种变更，不要提交密钥。');
  let content, delta;
  if (isSealed(old)) {
    if (b.encryptedPatch) {
      const env = unpack(old),
        p = unpack(prefix + JSON.stringify(b.encryptedPatch));
      if (!env || !p || p.patches || p.title !== env.title)
        throw new RelayError('需要相同标题的加密增量。');
      const prior = env.patches || [];
      if (p.iv === env.iv || prior.some((item) => item.iv === p.iv))
        throw new RelayError('请勿重用 IV。');
      if (prior.length >= 64) throw new RelayError('请提交完整加密检查点。', 413);
      content = prefix + JSON.stringify({ ...env, patches: [...prior, p] });
      if (bytes(content) > 65536) throw new RelayError('增量链过长，请提交完整加密检查点。', 413);
      delta = { kind: 'encrypted', envelope: p };
    } else {
      const env = unpack(prefix + JSON.stringify(b.envelope));
      if (!env) throw new RelayError('完全加密模式只接受密文。');
      content = prefix + JSON.stringify(env);
      delta = { kind: 'checkpoint', envelope: env };
    }
  } else {
    if (b.patch !== undefined) {
      const result = edit(old, b.patch);
      content = result.text;
      delta = { kind: 'plain', changes: result.changes };
    } else {
      content = b.content;
      validateText(content);
      delta = { kind: 'plain', changes: difference(old, content) };
    }
    if (isSealed(content)) throw new RelayError('禁止切换加密方式。');
  }
  validateText(content);
  if (bytes(JSON.stringify(delta)) > 420000) throw new RelayError('增量过大，请分批提交。', 413);
  return { content, delta, changed: content !== old };
}
// Authenticated handoffs use the same diff and revision rules as relay links.
export function taskDiff(prev, args) {
  const { address, baseVersion, ...body } = args;
  if (prev.version !== baseVersion) throw conflict();
  if (prev.version === 'new' && body.envelope !== undefined) return diff(emptySeal, body);
  if (prev.version === 'new' && body.patch !== undefined)
    throw new RelayError('首次请提交完整交接文档。');
  return diff(prev.content, body);
}
export async function relay(db, body, owner, now = Date.now, allow = true) {
  const { action, revision } = body || {};
  if (
    ![
      'create',
      'open',
      'peek',
      'save',
      'diff',
      'update',
      'history',
      'activity',
      'reuse',
      'claim',
      'destroy',
    ].includes(action)
  )
    throw new RelayError('未知操作。');
  if (action === 'create' && !allow) throw new RelayError('此服务已关闭临时中转。', 403);
  const token = action === 'create' ? hex(crypto.getRandomValues(new Uint8Array(32))) : body.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw gone();
  const hash = hex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))),
  );
  const time = now(),
    expires = time + windowMs;
  const q = (s, ...args) => db.prepare(s).bind(...args);
  const ai = ['open', 'diff', 'save', 'update'].includes(action) ? linkAgent(body.ai) : null;
  const record = (version, op) =>
    q(
      'INSERT INTO ai_activity(hash,version,created,operation,agent_id,label,source) SELECT hash,revision,?,?,?,?,? FROM relays WHERE hash=? AND revision=? AND expires>?',
      time,
      op,
      ai.id,
      ai.name,
      ai.source,
      hash,
      version,
      time,
    );
  const current = ' WHERE hash=? AND expires>?',
    checked = current + ' AND revision=?';
  const args = [hash, time, typeof revision === 'string' ? revision : ''];
  const next = crypto.randomUUID();
  const receipt = (row, extra = {}) => {
    if (!row) throw conflict();
    return {
      revision: row.revision,
      content: row.content,
      expiresAt: Number(row.expires),
      message: '临时保存至 ' + new Date(Number(row.expires)).toISOString(),
      ...extra,
    };
  };
  const run = async (query) => (await db.batch([query]))[0].results[0];
  const log = (version, parent, delta) =>
    q(
      'INSERT INTO handoff_changes(hash,version,parent,created,delta) SELECT hash,revision,?,?,? FROM relays WHERE hash=? AND revision=?',
      parent,
      time,
      JSON.stringify(delta),
      hash,
      version,
    );
  if (action === 'create') {
    const content = body.content ?? (body.secure === true ? emptySeal : '');
    if (filled(content)) validateText(content);
    if (
      isSealed(content) !== (body.secure === true) ||
      (isSealed(content) && filled(content) && !unpack(content))
    )
      throw new RelayError('交接模式不匹配。');
    const ops = [];
    // D1 has no local timer. Sweep bounded batches only when creating links.
    if (db.target === 'memories')
      ops.push(
        q('DELETE FROM relays WHERE hash IN (SELECT hash FROM relays WHERE expires<=? LIMIT 100)', time),
      );
    ops.push(
      q(
        'INSERT INTO relays(hash,content,revision,expires) VALUES(?,?,?,?)',
        hash,
        content,
        next,
        expires,
      ),
    );
    if (filled(content))
      ops.push(
        log(
          next,
          null,
          isSealed(content)
            ? { kind: 'checkpoint', envelope: unpack(content) }
            : { kind: 'plain', changes: difference('', content) },
        ),
      );
    await db.batch(ops);
    return receipt({ revision: next, content, expires }, { token });
  }
  if (action === 'peek') {
    const row = await q(
      'SELECT CASE WHEN revision=? THEN NULL ELSE content END AS content,revision,expires FROM relays' +
        current,
      args[2],
      hash,
      time,
    ).first();
    if (!row) throw gone();
    return receipt({ ...row, content: row.content ?? undefined });
  }
  if (action === 'open' || action === 'reuse') {
    const row = await run(
      q(
        'UPDATE relays SET expires=MAX(expires,?)' +
          (action === 'open' ? current : checked) +
          ' RETURNING content,revision,expires',
        expires,
        ...(action === 'open' ? [hash, time] : args),
      ),
    );
    if (!row && action === 'open') {
      await db.batch([q('DELETE FROM relays WHERE hash=? AND expires<=?', hash, time)]);
      throw gone();
    }
    if (row && ai) await db.batch([record(row.revision, 'read_memory')]);
    return receipt(row, ai ? { agent: ai } : {});
  }
  if (action === 'activity' || action === 'history') {
    const rows = await db.batch([
      q('SELECT revision,expires FROM relays' + current, hash, time),
      action === 'activity'
        ? q(...activityQuery(null, null, body, hash))
        : q(
            'SELECT seq,version,parent,created,delta FROM handoff_changes WHERE hash=? AND seq<? ORDER BY seq DESC LIMIT 12',
            hash,
            cursor(body.before),
          ),
    ]);
    const row = rows[0].results[0];
    if (!row) throw gone();
    return receipt(
      row,
      action === 'activity'
        ? { activity: activities(rows[1].results) }
        : { history: renderLog(rows[1].results) },
    );
  }
  const prior = await q('SELECT revision,content,expires FROM relays' + current, hash, time).first();
  if (!prior) throw gone();
  if (action === 'claim' && !owner) throw new RelayError('请先登录账号。', 401);
  if (prior.revision !== revision) throw conflict();
  if (action === 'destroy') {
    if (!(await run(q('DELETE FROM relays' + checked + ' RETURNING revision', ...args))))
      throw conflict();
    return { message: '临时内容已删除，原链接已失效。' };
  }
  if (action === 'claim') {
    if (!owner) throw new RelayError('请先登录账号。', 401);
    if (!filled(prior.content)) throw new RelayError('等待 AI 写入后再转存。');
    const project = 'relay-' + next;
    // Win the compare-and-swap before transferring history. Every following statement is gated by that win.
    const [won] = await db.batch([
      q('UPDATE relays SET revision=?' + checked + ' RETURNING revision', next, ...args),
      q(
        'INSERT INTO ' +
          db.target +
          '(owner,project,version,created,content) SELECT ?,?,?,?,content FROM relays WHERE hash=? AND revision=?',
        owner,
        project,
        next,
        time,
        hash,
        next,
      ),
      q(
        'UPDATE handoff_changes SET saved=?, hash=NULL WHERE hash=? AND EXISTS (SELECT 1 FROM relays WHERE hash=? AND revision=?)',
        next,
        hash,
        hash,
        next,
      ),
      q(
        'UPDATE ai_activity SET saved=?,hash=NULL WHERE hash=? AND EXISTS (SELECT 1 FROM relays WHERE hash=? AND revision=?)',
        next,
        hash,
        hash,
        next,
      ),
      q('DELETE FROM relays WHERE hash=? AND revision=?', hash, next),
    ]);
    if (!won.results.length) throw conflict();
    return { project, expiresAt: null, message: '文档与变更记录已永久保存到个人任务库。原链接已失效。' };
  }
  const { ai: reported, ...fields } = body;
  const { content, delta, changed } = diff(prior.content, fields);
  const info = { changed, kind: delta.kind, changes: changed ? delta.changes : [], parent: revision };
  if (ai) {
    delta.agent = info.agent = ai;
    if (action === 'diff') await db.batch([record(revision, 'diff')]);
  }
  if (action === 'diff')
    return receipt({ revision, expires: prior.expires }, { ...info, committed: false });
  if (!changed) {
    const row = await run(
      q(
        'UPDATE relays SET expires=MAX(expires,?)' + checked + ' RETURNING revision,expires',
        expires,
        ...args,
      ),
    );
    if (row && ai) await db.batch([record(revision, 'unchanged')]);
    return receipt(row, { ...info, committed: false });
  }
  const [updated] = await db.batch([
    q(
      'UPDATE relays SET content=?,revision=?,expires=MAX(expires,?)' +
        checked +
        ' RETURNING revision,expires',
      content,
      next,
      expires,
      ...args,
    ),
    log(next, revision, delta),
    ...(ai ? [record(next, 'update')] : []),
  ]);
  return receipt(updated.results[0], { ...info, committed: true });
}
