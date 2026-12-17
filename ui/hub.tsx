import { useEffect, useRef, useState } from 'preact/hooks';
import { Search, X, RefreshCw } from 'lucide-preact';
import Changes from './changes';

type Result = {
  token: string;
  revision: string;
  expiresAt: number;
  filled: boolean;
  secure: boolean;
  title?: string;
  content?: string;
};

export default function Lookup() {
  const input = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (result || error) input.current?.closest('section')?.scrollIntoView({ block: 'nearest' });
  }, [result, error]);

  async function lookup(value: string) {
    if (busy || !value.trim()) return;
    setBusy(true);
    setError('');
    setResult(null);
    setPrompt('');
    try {
      const res = await fetch('/api/relay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-HandoffLink': '1' },
        body: JSON.stringify({ action: 'lookup', prompt: value }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || '查询失败，请重试。');
      setResult(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : '查询失败，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lookup" aria-label="查询交接仓库" aria-busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void lookup(prompt);
        }}
      >
        <textarea
          ref={input}
          autoFocus={location.hash === '#library'}
          rows={1}
          maxLength={32768}
          autoComplete="off"
          spellCheck={false}
          aria-label="交接提示词或链接"
          placeholder="粘贴交接提示词或链接"
          disabled={busy}
          value={prompt}
          onInput={(e) => {
            setPrompt(e.currentTarget.value);
            setError('');
            setResult(null);
          }}
          onPaste={(e) => {
            const value = e.clipboardData.getData('text').trim();
            if (value.length > 32768) {
              e.preventDefault();
              setResult(null);
              setError('提示词太长，请只粘贴交接链接。');
              return;
            }
            if (
              value.startsWith('任务交接链接 ' + location.origin + '/r?k=') ||
              (value.startsWith(location.origin + '/') && !/\s/.test(value))
            ) {
              e.preventDefault();
              void lookup(value);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              void lookup(prompt);
            }
          }}
        />
        <button className="btn outline" type="submit" disabled={busy || !prompt.trim()}>
          <Search />
          {busy ? '查询中…' : '查看仓库'}
        </button>
      </form>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {result && (
        <article aria-label="仓库详情">
          <div className="line">
            <strong>交接仓库 · 只读</strong>
            <button className="ghost" onClick={() => lookup(location.origin + '/r?k=' + result.token)}>
              <RefreshCw />
              刷新
            </button>
            <button
              className="icon"
              aria-label="关闭仓库"
              onClick={() => {
                setResult(null);
                input.current?.focus();
              }}
            >
              <X />
            </button>
          </div>
          <small role="status">
            版本 {result.revision} · 临时保存至{' '}
            {new Date(result.expiresAt).toLocaleString('zh-CN', { hour12: false })}
          </small>
          <pre className="memory">
            {!result.filled
              ? '等待 AI 写入交接文档'
              : result.secure
                ? '🔒 ' + result.title + '（正文已加密）'
                : result.content}
          </pre>
          {result.filled && <Changes key={result.revision} token={result.token} />}
        </article>
      )}
    </section>
  );
}
