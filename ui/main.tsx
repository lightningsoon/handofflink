import { createRoot } from 'react-dom/client';
import { useState, useEffect, useRef } from 'react';
import Quick from './quick';
import Hub, { setOwner } from './hub';
import './globals.css';
import './quick.css';
import { X, KeyRound, UserRound, Clock3 } from 'lucide-react';

async function session(action: string, args = {}) {
  const res = await fetch('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Memory-Hub': '1' },
    body: JSON.stringify({ action, ...args }),
  });
  const value = await res.json();
  if (!res.ok) throw Error(value.error);
  return value;
}
type Actor = { id: string; expires: number | null; validUntil: number; name: string | null };
type Status = {
  agents: { id: string; label: string; expires: number | null }[];
  updates?: {
    version: string;
    enabled: boolean;
    warning?: string;
    checkedAt: number | null;
    nextCheckAt: number | null;
    failed: boolean;
    available: boolean;
    url?: string;
    latest?: string;
  };
  actor: Actor | null;
  ttl: number;
  registration: boolean;
  guests: boolean;
};
function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const draft = useRef('');
  const [mode, setMode] = useState('');
  const [secret, setSecret] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const actor = status?.actor,
    guest = !!actor?.expires;
  const hours = status ? status.ttl / 3600000 : 720;
  useEffect(() => {
    function renew(e: Event) {
      const expires = (e as CustomEvent).detail;
      setStatus((s) =>
        s?.actor?.expires && s.actor.expires < expires
          ? { ...s, actor: { ...s.actor, expires, validUntil: expires } }
          : s,
      );
    }
    window.addEventListener('renewed', renew);
    return () => window.removeEventListener('renewed', renew);
  }, []);
  const expire = actor?.expires
    ? new Date(actor.expires).toLocaleString('zh-CN', { hour12: false })
    : '';
  async function update() {
    const s = await session('status');
    setOwner(s.actor?.id || '');
    setStatus(s);
  }
  function view(m: string) {
    setError('');
    setSecret('');
    setNote('');
    setMode(m);
  }
  useEffect(() => {
    update().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (mode) box.current?.showModal();
    else box.current?.close();
  }, [mode]);
  useEffect(() => {
    if (!actor) return;
    const refresh = () => {
      if (Date.now() >= actor.validUntil) {
        draft.current = '';
        setStatus((s) => s && { ...s, actor: null });
        setOwner('');
        view('expired');
      }
    };
    const id = setInterval(refresh, 1000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', refresh);
    };
  }, [actor]);
  async function act(action: string, args = {}) {
    if (
      actor &&
      draft.current &&
      ['logout', 'destroyGuest', 'register', 'login', 'recover'].includes(action)
    ) {
      if (!confirm('修改尚未保存。请先取消并保存，或确认放弃本次编辑。')) return;
    }
    setBusy(true);
    setError('');
    try {
      const info = await session(action, {
        ...args,
        owner: actor?.id,
        guestId: guest ? actor?.id : undefined,
        claim: guest && ['register', 'login', 'recover'].includes(action),
      });
      if (info.key || info.recovery) {
        view(info.key ? 'key' : 'recovery');
        setSecret(info.key || info.recovery);
        setNote(
          info.key
            ? (info.aiId ? 'AI ID ' + info.aiId + ' · ' : '') +
                '有效期至 ' +
                new Date(info.expires).toLocaleString('zh-CN')
            : '',
        );
      } else view(action.endsWith('_ai') ? 'access' : '');
      if (info.moved?.length) {
        if (!info.recovery) view('success');
        setNote(
          '已转入 ' + info.moved.map((x: { to: string }) => x.to).join('、') + '，原访客 Key 已失效。',
        );
      }
      if (actor && !action.endsWith('_ai')) draft.current = '';
      await update();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!status)
    return (
      <main className="wrap">
        <p>{error || '正在打开记忆库…'}</p>
      </main>
    );
  const label = guest ? '访客临时库' : actor ? '个人记忆库' : '未登录';
  const authMode = ['login', 'register', 'recover', 'enter'].includes(mode);
  const title: Record<string, string> = {
    login: '登录账号',
    register: '注册账号',
    recover: '找回账号',
    enter: '使用访客 Key',
    key: '请保存 API Key',
    recovery: '请保存一次性恢复码',
    success: '已绑定账号',
    access: guest ? '管理临时库' : actor ? '管理个人记忆库' : '选择保存方式',
    expired: '会话已到期',
  };
  return (
    <>
      <Quick
        account={!!actor?.name}
        enabled={status.guests}
        onLogin={() => view(guest ? 'access' : 'login')}
        onRegister={!guest && status.registration ? () => view('register') : undefined}
        onManage={() => view('access')}
        username={actor?.name || ''}
      >
        <Hub
          draft={draft.current}
          onDraft={(v) => {
            draft.current = v;
          }}
          key={actor?.id || 'demo'}
          label={label}
          onAccess={() => view('access')}
          banner={
            <div className="identity">
              {guest ? (
                <>
                  <Clock3 />
                  <span>访客库将于 {expire} 到期并清理</span>
                  <button onClick={() => view('access')}>转入账号</button>
                </>
              ) : actor ? (
                <>
                  <UserRound />
                  <span>{actor.name} · 个人记忆库</span>
                  <button onClick={() => view('access')}>管理 API Key</button>
                </>
              ) : (
                <>
                  <UserRound />
                  <span>登录永久保存。临时中转请返回首页。</span>
                  <button onClick={() => view('access')}>选择保存方式</button>
                </>
              )}
            </div>
          }
        />
      </Quick>
      <dialog
        ref={box}
        className="auth"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy && !secret) view('');
        }}
      >
        {!secret && (
          <button
            disabled={busy}
            className="icon close"
            aria-label="关闭账号窗口"
            onClick={() => view('')}
          >
            <X />
          </button>
        )}
        <h2>{title[mode]}</h2>
        <fieldset disabled={busy}>
          {mode === 'access' && (
            <>
              {!actor && (
                <>
                  <p>注册后永久保存到本站账号。换设备登录同一服务器即可取回记录。</p>
                  <div className="actions">
                    <button className="btn primary" onClick={() => view('login')}>
                      登录账号
                    </button>
                    {status.registration && (
                      <button className="btn outline" onClick={() => view('register')}>
                        注册账号
                      </button>
                    )}
                  </div>
                  <hr />
                  <h3>高级用法 · API 与 MCP</h3>
                  <p>访客 Key 每次成功使用后保留 {hours} 小时。到期后临时记录及其历史会被删除。</p>
                  <div className="actions">
                    {status.guests && (
                      <button className="btn primary" onClick={() => act('guest')}>
                        <KeyRound />
                        创建访客 Key
                      </button>
                    )}
                    <button className="btn outline" onClick={() => view('enter')}>
                      已有 Key
                    </button>
                  </div>
                </>
              )}
              {guest && (
                <>
                  <p>
                    到期时间为 {expire}
                    。登录或注册后，你的所有已保存项目及版本将转入账号。同名项目会改名，所有访客凭据立即失效。请先保存当前修改。
                  </p>
                  <div className="actions">
                    <button className="btn primary" onClick={() => view('login')}>
                      登录并转入
                    </button>
                    {status.registration && (
                      <button className="btn outline" onClick={() => view('register')}>
                        注册并转入
                      </button>
                    )}
                  </div>
                  <p>退出后可凭原 Key 返回。销毁操作会立刻清除临时库。</p>
                  <button
                    className="btn danger"
                    onClick={() => confirm('立即删除所有访客记录和历史？') && act('destroyGuest')}
                  >
                    销毁临时库
                  </button>
                </>
              )}
              {actor && (
                <section className="ai-list">
                  <h3>我的 AI</h3>
                  <p>
                    每个助手或窗口单独用一个 Key，同名也能按 ID 查回操作。所有 Key
                    均可读写整个任务库。名称和 ID 不加密。
                  </p>
                  <form
                    className="ai-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      act('add_ai', { name: new FormData(e.currentTarget).get('aiName') });
                    }}
                  >
                    <input
                      name="aiName"
                      aria-label="AI 名称"
                      placeholder="如 Codex 研发"
                      required
                      maxLength={40}
                      autoComplete="off"
                    />
                    <button className="btn primary">添加 AI</button>
                  </form>
                  {status.agents.map((ai) => {
                    const active = ai.expires && ai.expires > Date.now();
                    const aiId = ai.id;
                    return (
                      <article key={ai.id}>
                        <strong>{ai.label}</strong> ·{' '}
                        {active
                          ? '有效至 ' + new Date(ai.expires!).toLocaleDateString('zh-CN')
                          : '已停用'}
                        <code>{ai.id}</code>
                        <div className="actions">
                          <button
                            className="ghost"
                            onClick={() => {
                              const name = prompt('新名称，历史记录保留原名', ai.label);
                              if (name && name !== ai.label) act('rename_ai', { aiId, name });
                            }}
                          >
                            改名
                          </button>
                          <button
                            className="ghost"
                            onClick={() => {
                              if (
                                !active ||
                                confirm('换 Key 后该 AI 的旧 Key 将立即失效，历史和 ID 保留。')
                              )
                                act('rotate_ai', { aiId });
                            }}
                          >
                            {active ? '更换 Key' : '重新启用'}
                          </button>
                          {active && (
                            <button
                              className="ghost"
                              onClick={() =>
                                confirm('只停用这一个 AI 的 Key，保留历史记录？') &&
                                act('revoke_ai', { aiId })
                              }
                            >
                              停用
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </section>
              )}
              {actor && !guest && (
                <>
                  <p>
                    {actor.name} 的账号 Key 有效期为 90 天。以下操作只影响共用 Key，不影响上方各个 AI
                    的独立 Key。
                  </p>
                  <div className="actions">
                    <button
                      className="btn primary"
                      onClick={() => confirm('生成新的共用 Key 并撤销旧的共用 Key？') && act('generate')}
                    >
                      生成共用 Key
                    </button>
                    <button
                      className="btn outline"
                      onClick={() => confirm('撤销共用 Key？') && act('revoke')}
                    >
                      撤销共用 Key
                    </button>
                  </div>
                </>
              )}
              {actor && (
                <>
                  <p>支持 Bearer 令牌的 MCP 客户端可使用这个地址</p>
                  <pre>{location.origin}/mcp</pre>
                  <p>
                    各个 AI 连接同一任务库后，直接说「去 Memory Hub 交接一下工作」或「从 Memory Hub
                    接手工作」。
                  </p>
                  {status.updates && (
                    <details className="release">
                      <summary>
                        自部署版本 v{status.updates.version} ·{' '}
                        {status.updates.available
                          ? '有新版本'
                          : status.updates.enabled
                            ? '每 30 天检查'
                            : '检查已关闭'}
                      </summary>
                      {status.updates.checkedAt && (
                        <p>
                          上次检查 {new Date(status.updates.checkedAt).toLocaleString('zh-CN')}
                          {status.updates.failed ? '，未能获取最新版本。' : ''}
                        </p>
                      )}
                      {status.updates.nextCheckAt && (
                        <p>下次检查 {new Date(status.updates.nextCheckAt).toLocaleString('zh-CN')}</p>
                      )}
                      {status.updates.available && (
                        <a href={status.updates.url} rel="noreferrer" target="_blank">
                          查看 {status.updates.latest} 并下载
                        </a>
                      )}
                      <p>
                        仅检查，不自动安装。关闭可能错过新模型和客户端的兼容修复。由部署者在服务器上管理。
                      </p>
                      <a
                        href="https://github.com/lightningsoon/memory-hub-backup/blob/main/CONNECT.md"
                        target="_blank"
                        rel="noreferrer"
                      >
                        更新设置与升级步骤
                      </a>
                    </details>
                  )}
                  <hr />
                  <button
                    className="btn outline"
                    onClick={() => confirm('确认已保存修改并退出？') && act('logout')}
                  >
                    退出登录
                  </button>
                </>
              )}
            </>
          )}
          {authMode && (
            <form
              key={mode}
              onSubmit={(e) => {
                e.preventDefault();
                act(mode, Object.fromEntries(new FormData(e.currentTarget)));
              }}
            >
              {mode === 'enter' ? (
                <label>
                  访客 API Key
                  <input className="name" name="key" type="password" autoComplete="off" required />
                </label>
              ) : (
                <>
                  <label>
                    用户名
                    <input
                      className="name"
                      name="name"
                      placeholder="3–32 位英文、数字、短横线或下划线"
                      autoComplete="username"
                      required
                    />
                  </label>
                  {mode === 'recover' && (
                    <label>
                      一次性恢复码
                      <input className="name" name="code" autoComplete="off" required type="password" />
                    </label>
                  )}
                  <label>
                    {mode === 'recover' ? '新密码' : '密码'}
                    <input
                      className="name"
                      type="password"
                      name="password"
                      placeholder="至少 12 个字符"
                      minLength={12}
                      maxLength={256}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      required
                    />
                  </label>
                </>
              )}
              {guest && <p>继续即将临时库转入此账号，原 Key 随即失效。</p>}
              {mode === 'recover' && <p>重置后旧恢复码、所有会话和个人 API Key 都将失效。</p>}
              <div className="actions">
                <button className="btn primary">{guest ? '确认转入' : title[mode]}</button>
                {mode === 'login' && (
                  <button type="button" className="ghost" onClick={() => view('recover')}>
                    忘记密码
                  </button>
                )}
              </div>
            </form>
          )}
          {secret && (
            <>
              <p>
                {mode === 'key'
                  ? '此 Key 只能在这里查看一次。请保存到密码管理器，不要发给 AI。'
                  : '忘记密码时，需要用户名和此恢复码。请将它保存到密码管理器，关闭后无法再次查看。'}
              </p>
              <pre className="secret">{secret}</pre>
            </>
          )}
          {note && <p>{note}</p>}
          {secret && (
            <button
              className="btn primary"
              onClick={() => view(note.startsWith('AI ID') ? 'access' : '')}
            >
              我已保存
            </button>
          )}
          {mode === 'expired' && <p>请重新登录。已到期的访客记录无法找回。</p>}
          {mode === 'success' && (
            <button className="btn primary" onClick={() => view('')}>
              完成
            </button>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="err">
            {error}
          </p>
        )}
      </dialog>
    </>
  );
}
createRoot(document.getElementById('app')!).render(<App />);
