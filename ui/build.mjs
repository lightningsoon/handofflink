import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';

const options = { bundle: true, jsx: 'automatic', jsxImportSource: 'preact', legalComments: 'eof' };
const client = await build({
  ...options,
  entryPoints: ['ui/main.tsx'],
  minify: true,
  outfile: 'public/main.js',
  metafile: true,
});
if (
  Object.keys(client.metafile.inputs).some((name) =>
    /node_modules\/(react|react-dom|lucide-react)\//.test(name),
  )
)
  throw Error('Unexpected React dependency in browser build');

// Run the same views at build time, without a browser, a session or a deployment URL.
const prerender = await build({
  ...options,
  platform: 'node',
  format: 'esm',
  write: false,
  outfile: 'shell.js',
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
    import {renderToString} from 'preact-render-to-string';
    import Quick from './ui/quick';
    export function page(path) {
      globalThis.location = {pathname:path, hash:'', origin:''};
      return renderToString(<Quick account={false} onManage={()=>{}} onRegister={()=>{}}/>);
    }
  `,
  },
});
const code = prerender.outputFiles.find((f) => f.path.endsWith('shell.js')).contents;
const { page } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
for (const [path, name, title] of [
  ['/', 'index', 'HandoffLink · One link, any agent.'],
  ['/guide', 'guide', '使用指南 · HandoffLink'],
]) {
  // Links work immediately. Prevent accidental input until event handlers are installed.
  const html = page(path).replace(/<(button|textarea)\b(?![^>]*\bdisabled\b)/g, '<$1 disabled');
  await writeFile(
    'public/' + name + '.html',
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="description" content="HandoffLink · One link, any agent. 把任务目标、进度和下一步交给另一个 AI，换个窗口接着做。"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/main.css"><script src="/main.js" defer></script></head><body><div id="app">${html}</div><noscript>请启用 JavaScript 后使用链接交接与账号功能。</noscript></body></html>`,
  );
}
