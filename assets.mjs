import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

const read = (name) => readFileSync(new URL('./public/' + name, import.meta.url));
const hash = (data, format = 'hex') => createHash('sha256').update(data).digest(format);
function asset(bytes, type) {
  return {
    type,
    version: hash(bytes).slice(0, 20),
    encodings: {
      identity: bytes,
      gzip: gzipSync(bytes, { level: 9 }),
      br: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
    },
  };
}

function encoding(header = '') {
  const weights = new Map();
  for (const part of header.toLowerCase().split(',')) {
    const [name, param] = part.trim().split(/\s*;\s*/);
    const weight = param === undefined ? 1 : Number(param.replace(/^q=/, ''));
    weights.set(name, Number.isFinite(weight) && weight >= 0 && weight <= 1 ? weight : 0);
  }
  const rank = (name) => weights.get(name) ?? weights.get('*') ?? 0;
  const best = rank('br') >= rank('gzip') ? 'br' : 'gzip';
  return rank(best) > 0 && rank(best) >= (weights.get('identity') ?? 0) ? best : 'identity';
}

// Only compress and cache this explicit set of public files. Never mix in account or relay responses.
export function publicAssets(guests, registration) {
  const script = asset(read('main.js'), 'text/javascript; charset=utf-8');
  const favicon = asset(read('favicon.svg'), 'image/svg+xml');
  const css = read('main.css').toString().trim();
  if (/<\/style/i.test(css)) throw Error('Invalid inline stylesheet');
  const styleHash = hash(css, 'base64');
  const index = (name) => {
    const body = read(name)
      .toString()
      .replace('<link rel="stylesheet" href="/main.css">', () => '<style>' + css + '</style>')
      .replaceAll('/favicon.svg', '/favicon.svg?v=' + favicon.version)
      .replace('/main.js', '/main.js?v=' + script.version)
      .replace('<div id="app">', '<div id="app" data-guests="' + guests + '">');
    const view = registration ? body : body.replace('<button disabled class="ghost">注册</button>', '');
    return asset(
      Buffer.from(guests ? view : view.replace('创建交接链接', '临时中转已关闭')),
      'text/html; charset=utf-8',
    );
  };
  const assets = new Map([
    ['/', index('index.html')],
    ['/guide', index('guide.html')],
    ['/main.js', script],
    ['/main.css', asset(read('main.css'), 'text/css; charset=utf-8')],
    ['/favicon.svg', favicon],
  ]);
  return (req, res, path) => {
    const item = assets.get(path);
    if (!item || !['GET', 'HEAD'].includes(req.method)) return false;
    const format = encoding(req.headers['accept-encoding']);
    const file = item.encodings[format];
    const tag = 'W/"' + item.version + '"';
    const page = item.type.startsWith('text/html');
    const immutable = !page && req.url === path + '?v=' + item.version;
    if (page)
      res.setHeader(
        'Content-Security-Policy',
        res.getHeader('Content-Security-Policy') + "; style-src 'self' 'sha256-" + styleHash + "'",
      );
    res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('ETag', tag);
    res.setHeader('Content-Type', item.type);
    if (req.headers['if-none-match'] === tag) {
      res.writeHead(304);
      res.end();
      return true;
    }
    if (format !== 'identity') res.setHeader('Content-Encoding', format);
    res.setHeader('Content-Length', file.length);
    res.end(req.method === 'HEAD' ? undefined : file);
    return true;
  };
}
