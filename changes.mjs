export class RelayError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export const bytes = (value) => new TextEncoder().encode(value).length;
export function validateText(value) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    !value.isWellFormed() ||
    value.includes('\0') ||
    bytes(value) > 65536
  )
    throw new RelayError('请输入有效的非空文档，编码后最多 64 KiB。');
}
// Compact replacement for legacy full-document submissions. Offsets count Unicode code points.
export function difference(a, b) {
  if (a === b) return [];
  const old = Array.from(a),
    next = Array.from(b);
  let left = 0,
    end = 0;
  while (left < old.length && old[left] === next[left]) left++;
  while (
    end < Math.min(old.length, next.length) - left &&
    old[old.length - end - 1] === next[next.length - end - 1]
  )
    end++;
  return [
    {
      at: left,
      before: old.slice(left, old.length - end).join(''),
      after: next.slice(left, next.length - end).join(''),
    },
  ];
}
// Apply each edit to the previous result. A missing offset requires an unambiguous match.
export function edit(text, patch) {
  if (!Array.isArray(patch) || patch.length > 64) throw new RelayError('patch 必须是最多 64 项的数组。');
  const changes = [];
  for (const item of patch) {
    const { at, before, after } = item || {};
    if (
      typeof before !== 'string' ||
      typeof after !== 'string' ||
      !before.isWellFormed() ||
      !after.isWellFormed() ||
      Object.keys(item).some((k) => !['at', 'before', 'after'].includes(k)) ||
      (at !== undefined && (!Number.isSafeInteger(at) || at < 0))
    )
      throw new RelayError('每项需要 before 和 after，at 为可选的 Unicode 字符偏移。');
    let offset;
    if (at !== undefined) {
      const chars = Array.from(text);
      if (at > chars.length) throw new RelayError('偏移超出文档。', 409);
      offset = chars.slice(0, at).join('').length;
    } else if (before === '') offset = text.length;
    else {
      offset = text.indexOf(before);
      if (offset !== text.lastIndexOf(before))
        throw new RelayError('匹配到多处文本，请补充上下文或指定 at。', 409);
    }
    if (offset < 0 || !text.startsWith(before, offset))
      throw new RelayError('原文不匹配，请重新读取。', 409);
    if (before === after) continue;
    changes.push({ at: at ?? Array.from(text.slice(0, offset)).length, before, after });
    text = text.slice(0, offset) + after + text.slice(offset + before.length);
    if (text.length > 65536) throw new RelayError('文档过长。');
  }
  validateText(text);
  return { text, changes };
}
export function renderLog(rows) {
  return rows.map(({ version, parent, created, delta, seq }) => {
    const d = JSON.parse(delta);
    return {
      version,
      parent,
      created: Number(created),
      seq: Number(seq),
      kind: d.kind,
      ...(d.agent ? { agent: d.agent } : {}),
      changes: d.kind === 'plain' ? d.changes : undefined,
    };
  });
}
export function cursor(value) {
  if (value === undefined) return Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(value) || value < 1) throw new RelayError('无效的分页游标。');
  return value;
}
export const savedLogSQL =
  'SELECT c.seq,c.version,c.parent,c.created,c.delta FROM handoff_changes c JOIN records r ON r.version=c.saved WHERE r.owner=? AND r.project=? AND c.seq<? ORDER BY c.seq DESC LIMIT 12';
