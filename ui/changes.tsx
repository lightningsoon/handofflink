'use client';
import { useState } from 'react';
import { History } from 'lucide-react';

type Entry = {
  version: string;
  parent: string | null;
  seq: number;
  created: number;
  kind: string;
  changes?: { at: number; before: string; after: string }[];
};
export default function Changes({
  token,
  project,
  owner,
}: {
  token?: string;
  project?: string;
  owner?: string;
}) {
  const [items, setItems] = useState<Entry[]>([]);
  const [visible, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  async function load(before?: number) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(token ? '/api/relay' : '/api/hub', {
        method: 'POST',
        headers: { 'X-Memory-Hub': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify(
          token
            ? { action: 'history', token, before }
            : { action: 'task_history', owner, args: { address: project, before } },
        ),
      });
      const data = (await response.json()) as { history: Entry[]; error?: string };
      if (!response.ok) throw Error(data.error || '暂时无法读取变更。');
      setItems((old) => (before ? [...old, ...data.history] : data.history));
      setMore(data.history.length === 12);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="logbook">
      <button
        className="ghost"
        aria-expanded={visible}
        onClick={() => {
          show(!visible);
          if (!visible) void load();
        }}
      >
        <History />
        {visible ? '收起变更' : '查看变更记录'}
      </button>
      {visible && (
        <section>
          {items.map((item) => (
            <details key={item.version}>
              <summary>
                {new Date(item.created).toLocaleString('zh-CN')} · {item.version.slice(0, 8)} ·{' '}
                {item.kind === 'plain'
                  ? item.changes?.length + ' 处变更'
                  : item.kind === 'encrypted'
                    ? '加密增量'
                    : '加密快照'}
              </summary>
              <p>上一版本　{item.parent?.slice(0, 8) || '初始版本'}</p>
              {item.changes?.map((change, i) => (
                <div key={i}>
                  {change.before && <pre className="removed">− {change.before}</pre>}
                  {change.after && <pre className="added">+ {change.after}</pre>}
                </div>
              ))}
              {item.kind !== 'plain' && <p>变更内容已加密，网页仅显示版本信息。</p>}
            </details>
          ))}
          {!items.length && !busy && !error && <p>还没有同步变更。</p>}
          {more && !busy && (
            <button className="ghost" onClick={() => load(items[items.length - 1].seq)}>
              更早的记录
            </button>
          )}
          {busy && <p>正在读取…</p>}
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </div>
  );
}
