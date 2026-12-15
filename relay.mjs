import { emptySeal, unpack, isSealed, prefix } from './handoff.mjs';
// Both hosts use the same atomic SQL. db.batch must roll back on failure.
export const windowMs = 30 * 86400000;
export class RelayError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export async function relay(db, body, owner, now = Date.now, allow = true) {
  const { action, revision } = body || {};
  let content = body?.content;
  if (action === 'create') {
    if (body.secure === true) {
      if (content !== undefined && !unpack(content)) throw new RelayError('加密交接仅接受密文包。');
      content ??= emptySeal;
    } else {
      content ??= '';
      if (isSealed(content)) throw new RelayError('请使用完全加密模式。');
    }
  }
  if (action === 'save') {
    if (body.envelope !== undefined) {
      if (
        content !== undefined ||
        Object.keys(body).some((k) => !['action', 'revision', 'token', 'envelope'].includes(k))
      )
        throw new RelayError('仅接受加密包和版本号。');
      content = prefix + JSON.stringify(body.envelope);
      if (!unpack(content)) throw new RelayError('无效的加密包。');
    } else if (isSealed(content)) throw new RelayError('请使用 envelope 提交加密包。');
  }
  if (!['create', 'open', 'peek', 'save', 'reuse', 'claim', 'destroy'].includes(action))
    throw new RelayError('未知操作。');
  if (action === 'create' && !allow) throw new RelayError('此服务已关闭临时中转。', 403);
  if (
    (action === 'save' || (action === 'create' && content !== '')) &&
    (typeof content !== 'string' || !content.trim() || new TextEncoder().encode(content).length > 65536)
  )
    throw new RelayError('请输入非空内容，最多 64 KiB。');
  const token =
    action === 'create'
      ? Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
          n.toString(16).padStart(2, '0'),
        ).join('')
      : body.token;
  const gone = () => new RelayError('链接无效、已过期或已转入账号。请核对完整链接。', 410);
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw gone();
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('');
  const time = now(),
    expires = time + windowMs;
  const q = (s, ...a) => db.prepare(s).bind(...a);
  const sweep = q(
    'DELETE FROM relays WHERE hash IN (SELECT hash FROM relays WHERE expires<=? LIMIT 100)',
    time,
  );
  const current = ' WHERE hash=? AND expires>?';
  const checked = current + ' AND revision=?';
  const args = [hash, time, typeof revision === 'string' ? revision : ''];
  if (action === 'save') {
    const prior = await q('SELECT content FROM relays' + current, hash, time).first();
    if (!prior) throw gone();
    if (isSealed(prior.content) !== isSealed(content))
      throw new RelayError('交接模式不匹配，禁止切换加密方式。');
  }
  const next = crypto.randomUUID();
  let query;
  if (action === 'create')
    query = q(
      'INSERT INTO relays(hash,content,revision,expires) VALUES(?,?,?,?) RETURNING revision,expires',
      hash,
      content,
      next,
      expires,
    );
  if (action === 'peek') query = q('SELECT content,revision,expires FROM relays' + current, hash, time);
  if (action === 'open')
    query = q(
      'UPDATE relays SET expires=MAX(expires,?)' + current + ' RETURNING content,revision,expires',
      expires,
      hash,
      time,
    );
  if (action === 'reuse')
    query = q(
      'UPDATE relays SET expires=MAX(expires,?)' + checked + ' RETURNING revision,expires',
      expires,
      ...args,
    );
  if (action === 'save')
    query = q(
      'UPDATE relays SET content=?,revision=?,expires=MAX(expires,?)' +
        checked +
        ' RETURNING revision,expires',
      content,
      next,
      expires,
      ...args,
    );
  if (action === 'destroy') query = q('DELETE FROM relays' + checked + ' RETURNING revision', ...args);
  if (action === 'claim') {
    if (!owner) throw new RelayError('请先登录账号。', 401);
    const project = 'relay-' + next;
    if (
      await q('SELECT 1 FROM relays' + checked + " AND content IN ('','MH1:pending')", ...args).first()
    )
      throw new RelayError('等待 AI 写入后再转存。');
    const insert = q(
      'INSERT INTO ' +
        db.target +
        '(owner,project,version,created,content) SELECT ?,?,?,?,content FROM relays' +
        checked,
      owner,
      project,
      next,
      time,
      ...args,
    );
    const [, added] = await db.batch([sweep, insert, q('DELETE FROM relays' + checked, ...args)]);
    if (added.meta.changes)
      return { project, expiresAt: null, message: '已永久保存到个人记忆库。原链接已失效。' };
  } else {
    const [, result] = await db.batch([sweep, query]);
    const row = result.results[0];
    if (row) {
      if (action === 'destroy') return { message: '临时内容已删除，原链接已失效。' };
      const expiresAt = row.expires;
      return {
        token: action === 'create' ? token : undefined,
        revision: row.revision,
        content: action === 'create' ? content : row.content,
        expiresAt,
        message: '临时保存至 ' + new Date(expiresAt).toISOString(),
      };
    }
  }
  if (!(await q('SELECT 1 FROM relays' + current, hash, time).first())) throw gone();
  throw new RelayError('记忆已更新。请重新读取最新版本后再操作。', 409);
}
