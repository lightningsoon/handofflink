import {
  patchProtocol,
  sealedProtocol,
  emptySeal,
  unpack,
  isSealed,
  brief,
  protocol,
  cryptoSpec,
} from './handoff.mjs';
// The same URL serves readable HTML, a JSON representation and revision-checked writes.
import { RelayError } from './relay.mjs';
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
};
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export async function serveLink(req, invoke) {
  const url = new URL(req.url);
  const token = url.searchParams.get('k');
  const json = (data, status = 200) => Response.json(data, { status, headers });
  const wantsJSON = req.headers.get('accept')?.includes('application/json');
  const html = (markup, status = 200) =>
    new Response(
      `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>任务交接 · Memory Hub</title><style>
 *{box-sizing:border-box}body{color:#202039;font:16px/1.75 system-ui,sans-serif;margin:auto;width:min(90%,740px);padding:42px 0;background:linear-gradient(120deg,#efedff,#f4f8ff);min-height:100vh}a{color:#5741cb;text-decoration:none;font-weight:600}h1{letter-spacing:-.04em;margin:24px 0 10px}article{background:#fff;padding:clamp(18px,4vw,33px);border:1px solid #dfdff3;border-radius:20px;box-shadow:0 20px 44px #3726810b}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}footer,details{color:#585b77;font-size:14px;margin-top:21px;overflow-wrap:anywhere}summary{cursor:pointer}nav{display:flex;gap:20px;flex-wrap:wrap;margin-top:18px}.time{color:#543ec3;font-size:15px}h2{font-size:20px;margin:0}</style></head><body><a href="/">Memory Hub + Backup</a><h1>任务交接</h1>` +
        markup +
        `</body></html>`,
      { status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } },
    );
  try {
    if (
      req.method === 'HEAD' ||
      req.headers.get('sec-purpose')?.includes('prefetch') ||
      req.headers.get('purpose') === 'prefetch'
    )
      return new Response(null, { headers, status: 204 });
    if (req.method === 'POST') {
      if (
        req.headers.get('sec-fetch-site') === 'cross-site' ||
        (req.headers.has('origin') && req.headers.get('origin') !== url.origin)
      )
        throw new RelayError('来源不匹配。', 403);
      if (!/^application\/json\b/i.test(req.headers.get('content-type') || ''))
        throw new RelayError('请使用 application/json。', 415);
      if (Number(req.headers.get('content-length')) > 420000) throw new RelayError('请求过大。', 413);
      const reader = req.body?.getReader();
      let length = 0;
      const decoder = new TextDecoder();
      let raw = '';
      if (reader)
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 420000) {
            await reader.cancel();
            throw new RelayError('请求过大。', 413);
          }
          raw += decoder.decode(value, { stream: true });
        }
      let body;
      try {
        body = JSON.parse(raw + decoder.decode());
      } catch {
        throw new RelayError('需要 JSON 格式的 revision 和 content。');
      }
      if (
        !body ||
        Object.keys(body).some(
          (k) => !['op', 'ai', 'content', 'patch', 'encryptedPatch', 'revision', 'envelope'].includes(k),
        )
      )
        throw new RelayError('不得提交密钥或额外字段。');
      const { op = 'update', ...fields } = body;
      if (!['diff', 'update'].includes(op)) throw new RelayError('仅支持 diff 或 update。');
      const result = await invoke({ ...fields, action: op, token });
      return json({
        ...result,
        message:
          (result.committed ? '已更新。' : result.changed ? '差异预览，未提交。' : '没有变更。') +
          result.message,
      });
    }
    if (req.method !== 'GET') throw new RelayError('仅支持 GET 和 POST。', 405);
    if (url.searchParams.get('history') === '1' || url.searchParams.get('activity') === '1')
      return json(
        await invoke({
          action: url.searchParams.get('activity') === '1' ? 'activity' : 'history',
          agent: url.searchParams.get('agent') ?? undefined,
          token,
          before: url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined,
        }),
      );
    let ai;
    if (req.headers.has('x-memory-hub-ai')) {
      try {
        ai = JSON.parse(decodeURIComponent(req.headers.get('x-memory-hub-ai')));
      } catch {
        throw new RelayError('AI 身份头格式错误。');
      }
    }
    const result = await invoke({ action: 'open', token, ai });
    const secure = isSealed(result.content);
    const envelope = unpack(result.content);
    const filled = Boolean(result.content && result.content !== emptySeal);
    const title = secure ? envelope?.title || '加密任务' : '交接文档';
    const instructions = protocol + ' ' + (secure ? sealedProtocol + cryptoSpec : patchProtocol);
    const example = secure
      ? { revision: result.revision, envelope: { title: '项目交接', iv: '…', box: '…' } }
      : { revision: result.revision, content: '完整 Markdown 交接文档' };
    if (url.searchParams.get('download') === '1' && filled) {
      return new Response(secure ? JSON.stringify(envelope) : result.content, {
        headers: {
          ...headers,
          'Content-Type': secure ? 'application/json' : 'text/markdown; charset=utf-8',
          'Content-Disposition': 'attachment; filename="handoff.' + (secure ? 'json' : 'md') + '"',
        },
      });
    }
    if (wantsJSON)
      return json({
        ...result,
        secure,
        status: filled ? 'ready' : 'empty',
        content: secure ? undefined : result.content,
        envelope: secure ? envelope : undefined,
        instructions,
        template: brief,
        example,
      });
    const date = new Date(result.expiresAt + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
    const article = filled
      ? secure
        ? '<h2>' + escape(title) + '</h2><p>正文已加密。请让接手 AI 在本地用单独的密钥解密。</p>'
        : '<pre>' + escape(result.content) + '</pre>'
      : '<h2>等待 AI 写入交接文档</h2>从管理页复制「同步任务」提示词，发给当前 AI。';
    return html(
      '<p class="time">' +
        (secure ? '完全加密' : '网页可读') +
        ' · 临时保存至 ' +
        date +
        '（北京时间）</p><article>' +
        article +
        '</article>' +
        '<nav><a href="">刷新</a><a href="/#r=' +
        token +
        '">复制提示词与转存</a>' +
        (filled
          ? '<a download href="?k=' +
            token +
            '&amp;download=1">' +
            (secure ? '导出加密包' : '导出 Markdown') +
            '</a>'
          : '') +
        '</nav>' +
        '<footer>每次主动使用保留 30 天。持有链接即可更新、转存或删除。请勿公开。</footer><details><summary>交接规范与读写说明</summary><pre>' +
        escape(brief) +
        '</pre><p>' +
        escape(instructions) +
        '</p><pre>' +
        escape(JSON.stringify(example)) +
        '</pre></details>',
    );
  } catch (e) {
    const status = e instanceof RelayError ? e.status : 500;
    const error = e instanceof RelayError ? e.message : '当前无法访问，请稍后重试。';
    return wantsJSON || req.method !== 'GET'
      ? json({ error }, status)
      : html('<article>' + escape(error) + '</article>', status);
  }
}
