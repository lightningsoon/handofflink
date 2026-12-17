'use client';
import { useState } from 'preact/hooks';
import { isSealed, titleOf } from '../handoff.mjs';
import { History } from 'lucide-preact';

type Agent = { id: string; name: string; source: string };
type Entry = {
  agent?: Agent;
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
        headers: { 'X-HandoffLink': '1', 'Content-Type': 'application/json' },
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
                {item.agent && (
                  <>
                    {item.agent.name} {item.agent.source === 'link' ? '（自报）' : ''} ·{' '}
                    {item.agent.id.replace(/^link-/, '').slice(0, 8)} ·{' '}
                  </>
                )}
                {new Date(item.created).toLocaleString('zh-CN')} · {item.version.slice(0, 8)} ·{' '}
                {item.kind === 'plain'
                  ? item.changes?.length + ' 处变更'
                  : item.kind === 'encrypted'
                    ? '加密增量'
                    : '加密快照'}
              </summary>
              {item.agent && <p>AI ID　{item.agent.id}</p>}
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
      <Activity token={token} owner={owner} project={project} />
    </div>
  );
}
type Operation = { seq: number; created: number; version: string; operation: string; agent: Agent };
const verbs: Record<string, string> = {
  read_memory: '读取',
  preview_backup: '回看版本',
  sync_task: '交接',
  backup_memory: '备份',
  restore_backup: '恢复',
  save_memory: '保存',
  update: '更新',
  unchanged: '无变更',
  diff: '比较差异',
};
function Activity({ token, owner, project }: { token?: string; owner?: string; project?: string }) {
  const [visible, show] = useState(false),
    [busy, setBusy] = useState(false),
    [items, setItems] = useState<Operation[]>([]),
    [error, setError] = useState(''),
    [input, setInput] = useState(''),
    [filter, setFilter] = useState(''),
    [more, setMore] = useState(false);
  const [snapshot, setSnapshot] = useState<{ seq: number; content: string } | null>(null);
  async function preview(item: Operation) {
    setSnapshot(null);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/hub', {
        method: 'POST',
        headers: { 'X-HandoffLink': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview_backup',
          owner,
          args: { address: project, backupId: item.version },
        }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '无法读取这一版。');
      setSnapshot({
        seq: item.seq,
        content: isSealed(data.content)
          ? '《' + titleOf(data.content) + '》正文已加密。请用持有原密钥的本地助手回看。'
          : data.content,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function load(agent: string, before?: number) {
    setBusy(true);
    setError('');
    if (!before) {
      setSnapshot(null);
      setFilter(agent);
      setItems([]);
      setMore(false);
    }
    try {
      const response = await fetch(token ? '/api/relay' : '/api/hub', {
        method: 'POST',
        headers: { 'X-HandoffLink': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify(
          token
            ? { action: 'activity', token, before, agent }
            : { action: 'task_activity', owner, args: { address: project, before, agent } },
        ),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '暂时无法读取记录。');
      setItems((old) => (before ? [...old, ...data.activity] : data.activity));
      setMore(data.activity.length === 20);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="ghost"
        disabled={busy}
        aria-expanded={visible}
        onClick={() => {
          show(!visible);
          if (!visible) void load(input.trim());
        }}
      >
        <History />
        {visible ? '收起操作记录' : 'AI 操作记录'}
      </button>
      {visible && (
        <section className="ai-list">
          <form
            className="ai-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void load(input.trim());
            }}
          >
            <input
              aria-label="按 AI 名称或 ID 查找"
              value={input}
              placeholder="当时的完整名称或 ID"
              onInput={(e) => setInput(e.currentTarget.value)}
              maxLength={64}
            />
            <button disabled={busy} className="ghost">
              查找
            </button>
            {filter && (
              <button
                type="button"
                disabled={busy}
                className="ghost"
                onClick={() => {
                  setInput('');
                  void load('');
                }}
              >
                全部
              </button>
            )}
          </form>
          <p>{token ? '名称和 ID 由链接使用者自报。' : ''}点击名称可按 ID 查看该助手的全部操作。</p>
          {items.map((i) => (
            <article key={i.seq}>
              <button
                className="ghost"
                disabled={busy}
                onClick={() => {
                  setInput(i.agent.id);
                  void load(i.agent.id);
                }}
              >
                {i.agent.name}
                {i.agent.source === 'link' ? '（自报）' : ''}
              </button>{' '}
              · {verbs[i.operation] || i.operation} · {new Date(i.created).toLocaleString('zh-CN')}
              <code>ID　{i.agent.id}</code>
              <code>版本　{i.version}</code>
              {project &&
                i.agent.source !== 'link' &&
                (snapshot?.seq === i.seq ? (
                  <>
                    <button className="ghost" onClick={() => setSnapshot(null)}>
                      收起快照
                    </button>
                    <pre>{snapshot.content}</pre>
                  </>
                ) : (
                  <button className="ghost" disabled={busy} onClick={() => preview(i)}>
                    查看当时版本
                  </button>
                ))}
            </article>
          ))}
          {busy ? (
            <p>正在读取…</p>
          ) : error ? (
            <p role="alert">{error}</p>
          ) : !items.length ? (
            <p>未找到操作记录。</p>
          ) : null}
          {more && !busy && (
            <button className="ghost" onClick={() => load(filter, items[items.length - 1].seq)}>
              更早的操作
            </button>
          )}
        </section>
      )}
    </>
  );
}
