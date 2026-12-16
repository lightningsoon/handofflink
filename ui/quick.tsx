'use client';
import Lookup from './hub';
import Usage from './usage';
import Changes from './changes';
import { useEffect, useRef, useState } from 'preact/hooks';
import { emptySeal, isSealed, titleOf, promptFor } from '../handoff.mjs';
import {
  Copy,
  LockKeyhole,
  ShieldCheck,
  Link2,
  RefreshCw,
  Clock3,
  BookOpen,
  Trash2,
  Download,
  Plus,
  UserRound,
  ArrowRight,
  ArrowUpRight,
  ArrowLeft,
  Zap,
} from 'lucide-preact';

const logo =
  typeof document === 'undefined'
    ? '/favicon.svg'
    : (document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href ?? '/favicon.svg');
type Props = {
  account: boolean;
  onLogin?: () => void;
  onRegister?: () => void;
  onManage?: () => void;
  username?: string;
  signIn?: string;
  enabled?: boolean;
  download?: boolean;
};
const stamp = (t: number) => new Date(t).toLocaleString('zh-CN', { hour12: false }) + '（本地时间）';
export default function Quick(props: Props) {
  const [route, setRoute] = useState(location.hash);
  useEffect(() => {
    const update = () => setRoute(window.location.hash);
    if (props.account && props.download && !location.hash && location.search === '?resume=1') {
      const back = sessionStorage.getItem('mh-return');
      sessionStorage.removeItem('mh-return');
      if (back && /^[a-f0-9]{64}$/.test(back)) history.replaceState(null, '', '/#r=' + back);
    }
    update();
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  if (location.pathname === '/guide') return <Guide onManage={props.onManage} />;
  return <Sheet {...props} key={route} initial={route.startsWith('#r=') ? route.slice(3) : ''} />;
}
function Sheet({
  account,
  onLogin,
  onRegister,
  onManage,
  username,
  signIn,
  enabled = true,
  download,
  initial,
}: Props & { initial: string }) {
  const [token, setToken] = useState(initial),
    [revision, setRevision] = useState('');
  const [content, setContent] = useState(''),
    [expires, setExpires] = useState(0);
  const [error, setError] = useState(''),
    [done, setDone] = useState(''),
    [busy, setBusy] = useState(!!initial);
  const [feedback, setFeedback] = useState(''),
    [copyName, setCopyName] = useState('');
  const [localHTTP, setLocalHTTP] = useState(false);
  const started = useRef(false),
    lock = useRef(false),
    input = useRef<HTMLInputElement>(null);
  const url = token ? location.origin + '/r?k=' + token : '';
  const [mode, setMode] = useState(false);
  const [manual, setManual] = useState('');

  const secure = revision ? isSealed(content) : mode;
  const filled = !!content && content !== emptySeal;
  const prompt = token ? promptFor(url, secure) : '';
  async function run(action: string, copy = false) {
    const quiet = action === 'peek';
    if (lock.current) return;
    lock.current = true;
    if (!quiet) {
      setBusy(true);
      setError('');
    }
    try {
      const response = await fetch('/api/relay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Memory-Hub': '1' },
        body: JSON.stringify({
          action,
          token,
          revision,
          ...(action === 'create' ? { secure: mode } : {}),
        }),
      });
      const data = (await response.json()) as {
        token?: string;
        revision: string;
        expiresAt: number;
        message: string;
        project?: string;
        content?: string;
        error?: string;
      };
      if (!response.ok) {
        if (response.status === 410) {
          setContent('');
          setRevision('');
          setExpires(0);
          setDone(data.error || '链接已失效。');
          setToken('');
          history.replaceState(null, '', '/');
          return;
        }
        throw Error(data.error || '操作未完成。');
      }
      if (action === 'destroy' || action === 'claim') {
        setDone(data.project ? data.message + ' 可通过 MCP 查询项目 ' + data.project : data.message);
        setToken('');
        setContent('');
        setRevision('');
        setExpires(0);
        history.replaceState(null, '', '/');
        return;
      }
      if (data.token) {
        setToken(data.token);
        history.replaceState(null, '', '/#r=' + data.token);
      }
      if (data.content !== undefined) {
        setContent(data.content);
      }
      if (!quiet || revision !== data.revision)
        setFeedback(
          copy
            ? '已续期'
            : action === 'create'
              ? '已创建交接链接'
              : quiet
                ? 'AI 已更新交接文档'
                : '已读取',
        );
      setExpires(data.expiresAt);
      setRevision(data.revision);
      if (action === 'create' && data.token) {
        const message = promptFor(location.origin + '/r?k=' + data.token, isSealed(data.content || ''));
        try {
          await navigator.clipboard.writeText(message);
          setCopyName('链接和提示词');
        } catch {
          // Browsers can require a second gesture after the network round trip.
          setCopyName('');
        }
      }
    } catch (e) {
      if (!quiet) setError(e instanceof Error ? e.message : '暂时无法连接。');
    } finally {
      if (!quiet) setBusy(false);
      lock.current = false;
    }
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    setLocalHTTP(location.protocol === 'http:');
    if (initial) void run('open');
  }, []);
  useEffect(() => {
    if (!revision || done) return;
    const refresh = () => {
      if (!document.hidden) void run('peek');
    };
    const timer = setInterval(refresh, 20000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [token, revision, done]);
  async function copyLink(text: string, label: string) {
    setCopyName('');
    setManual('');
    try {
      await navigator.clipboard.writeText(text);
      setCopyName(label);
      await run('open', true);
    } catch {
      setManual(text);
    }
  }
  const login = signIn ? (
    <a
      className="btn dark"
      target="_top"
      href={signIn}
      onClick={() => {
        if (token) sessionStorage.setItem('mh-return', token);
        else sessionStorage.removeItem('mh-return');
      }}
    >
      登录账号
    </a>
  ) : (
    <button className="btn dark" disabled={!onLogin} onClick={onLogin}>
      <UserRound />
      登录
    </button>
  );
  return (
    <div className="quick">
      <header>
        <div className="top wrap">
          <a className="logo" href="/">
            <img src={logo} width="39" height="39" alt="" />
            Memory Hub <span>+ Backup</span>
          </a>
          <nav>
            {account ? (
              <>
                {onManage && (
                  <button className="btn dark person" onClick={onManage} title="管理账号">
                    <UserRound />
                    {username}
                  </button>
                )}
              </>
            ) : (
              <>
                {onRegister && (
                  <button className="ghost" onClick={onRegister}>
                    注册
                  </button>
                )}
                {login}
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="sheet">
        <section className="hero">
          <span className="tag">Task handoff · 任务交接</span>
          <h1>
            换个 AI，<em>接着做。</em>
          </h1>
          <p className="subtitle">
            {token || done ? '同一个链接，随时继续任务。' : '把项目目标、进度和下一步交给另一个 AI。'}
          </p>
        </section>
        {done ? (
          <div className="pad finished">
            <p role="status">{done}</p>
            <a className="btn primary" href="/">
              新建交接
            </a>
          </div>
        ) : (
          <div className="pad">
            {!token ? (
              <>
                <section className="handoff-flow" aria-label="交接示例">
                  <div className="flow-head">
                    <strong>
                      <Zap size={17} />用 MCP 交接
                    </strong>
                    <a href="/guide">
                      接入与使用指南 <ArrowUpRight size={15} />
                    </a>
                  </div>
                  <div className="flow-steps">
                    <div>
                      <small>当前 AI</small>
                      <p>去 Memory Hub 交接一下工作。</p>
                    </div>
                    <ArrowRight className="flow-arrow" size={20} aria-hidden="true" />
                    <div>
                      <small>下一个 AI</small>
                      <p>从 Memory Hub 接手工作。</p>
                    </div>
                  </div>
                  <a className="proof" href="/guide#case">
                    <span>交接实测</span>
                    <div>
                      105 条 AI 回复<b>55,302 字符</b>
                    </div>
                    <ArrowRight size={16} aria-hidden="true" />
                    <div>
                      交接文档<b>2,287 字符</b>
                    </div>
                    <div>
                      篇幅缩短<b>95.9%</b>
                    </div>
                  </a>
                </section>
                <div className="get">
                  <h2 className="fallback">不登录，临时链接交接</h2>
                  <div
                    className="choices"
                    role="group"
                    aria-label="加密方式"
                    aria-describedby="mode-description"
                  >
                    <button
                      className="choice"
                      disabled={busy}
                      aria-pressed={!mode}
                      onClick={() => setMode(false)}
                    >
                      <ShieldCheck />
                      传输加密
                    </button>
                    <button
                      className="choice"
                      disabled={busy}
                      aria-pressed={mode}
                      onClick={() => setMode(true)}
                    >
                      <LockKeyhole />
                      完全加密
                    </button>
                  </div>
                  <p id="mode-description" className="modeNote">
                    {mode
                      ? '网页只显示标题。密钥丢失后无法找回正文，请单独备份。'
                      : '服务器和持有链接的人都能查看正文。'}
                  </p>
                  <button
                    className="btn primary"
                    onClick={() => run('create')}
                    disabled={busy || !enabled}
                  >
                    <Link2 />
                    {!enabled ? '临时中转已关闭' : busy ? '正在生成…' : '创建交接链接'}
                  </button>

                  {localHTTP && <p className="keyhint">当前使用 HTTP，传输未加密。仅供本地测试。</p>}
                </div>
                <Lookup />
              </>
            ) : (
              <>
                <div className="line heading">
                  <strong>
                    <Link2 />
                    {secure ? '完全加密' : localHTTP ? '本机 HTTP' : '传输加密'} ·{' '}
                    {filled ? '已同步' : '等待写入'}
                  </strong>
                  <a className="ghost" href="/">
                    <Plus />
                    新建交接
                  </a>
                </div>
                {revision && (
                  <>
                    {copyName && (
                      <p className="copied" role="status">
                        {copyName}已复制，直接粘贴给 AI 即可。
                      </p>
                    )}
                    <p className="explain">同一段提示词，先发给当前 AI，再发给接手的 AI。</p>
                    {secure && (
                      <p className="keyhint">
                        密钥丢失后无法找回正文。请备份本地密钥目录，对话中只展示标题、指纹和查找命令。
                      </p>
                    )}
                    <button
                      className="btn primary sendPrompt"
                      disabled={busy}
                      onClick={() => copyLink(prompt, '链接和提示词')}
                    >
                      <Copy />
                      {copyName === '链接和提示词' ? '再次复制链接和提示词' : '复制链接和提示词'}
                    </button>
                    {manual && (
                      <label>
                        请手动复制
                        <textarea readOnly value={manual} onFocus={(e) => e.currentTarget.select()} />
                      </label>
                    )}
                    <details className="prompt">
                      <summary>查看链接</summary>
                      <div className="linkrow">
                        <input
                          ref={input}
                          aria-label="中转链接"
                          readOnly
                          value={url}
                          onFocus={(e) => e.currentTarget.select()}
                        />
                        <button className="btn outline" onClick={() => copyLink(url, '链接')}>
                          仅复制链接
                        </button>
                      </div>
                    </details>
                    <div className="line">
                      <a className="ghost" href={url} rel="noreferrer" target="_blank">
                        <BookOpen />
                        查看交接
                      </a>
                      {filled && (
                        <a className="ghost" href={url + '&download=1'} download>
                          <Download />
                          {secure ? '导出加密包' : '导出 Markdown'}
                        </a>
                      )}
                      <button className="ghost" onClick={() => run('open')} disabled={busy}>
                        <RefreshCw />
                        刷新
                      </button>
                    </div>
                    {filled && (
                      <pre className="memory">{secure ? '🔒 ' + titleOf(content) : content}</pre>
                    )}
                    {filled && <Changes key={revision} token={token} />}
                    <div role="status" className="receipt">
                      <Clock3 />
                      <span>
                        {feedback} · 临时保存至 {stamp(expires)}
                      </span>
                    </div>
                  </>
                )}
                {!revision &&
                  (busy ? <p>正在读取…</p> : <button onClick={() => run('open')}>重试</button>)}
              </>
            )}
            {error && (
              <p className="err" role="alert">
                {error}
              </p>
            )}
            {!token ? (
              <div className="retention">
                <span>
                  <Clock3 />
                  不注册，临时保存 30 天，每次使用自动刷新
                </span>
                <span>
                  <BookOpen />
                  {account ? '转入任务库后永久保存' : '注册后永久保存'}
                </span>
              </div>
            ) : (
              <div className="line caution">
                <span>持有链接即可更新、转存或删除此任务。请勿公开。</span>
                {revision && (
                  <button
                    className="icon"
                    disabled={busy}
                    aria-label="销毁链接"
                    title="销毁链接"
                    onClick={() => confirm('删除内容并立即作废链接？') && run('destroy')}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {!done && token && (
          <div className="line keep">
            <span>
              {filled
                ? '转入账号后永久保存，原链接随即失效。'
                : account
                  ? '个人任务库中的文档永久保存。'
                  : '不注册，临时保存 30 天，每次使用自动刷新。注册后可转入任务库永久保存。'}
            </span>
            {filled ? (
              account ? (
                <button
                  className="ghost"
                  disabled={busy}
                  onClick={() => confirm('永久保存到当前账号并作废原链接？') && run('claim')}
                >
                  转入个人任务库
                </button>
              ) : (
                login
              )
            ) : !account ? (
              login
            ) : null}
          </div>
        )}
        {!token && !done && typeof window !== 'undefined' && <Usage />}
        <footer>
          <a className="ghost" href="/guide">
            <BookOpen />
            使用指南
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="https://github.com/lightningsoon/memory-hub-backup/releases/latest/download/Memory-Hub-Backup-selfhost.zip"
            referrerPolicy="no-referrer"
            target="_blank"
            rel="noreferrer"
            className="ghost"
          >
            <Download />
            下载自部署版
          </a>
        </footer>
      </main>
    </div>
  );
}

function Guide({ onManage }: Pick<Props, 'onManage'>) {
  useEffect(() => {
    document.title = '使用指南 · Memory Hub + Backup';
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="quick">
      <header>
        <div className="top wrap">
          <a className="logo" href="/">
            <img src={logo} width="39" height="39" alt="" />
            Memory Hub <span>+ Backup</span>
          </a>
          <a href="/" className="ghost">
            <ArrowLeft />
            返回首页
          </a>
        </div>
      </header>
      <main className="sheet guide">
        <h1>交接使用指南</h1>
        <p>多个 AI 通过同一项目或链接接力工作。</p>
        <section id="mcp">
          <h2>首次连接 AI（MCP）</h2>
          <ol>
            <li>
              打开「MCP 设置」，登录账号或创建访客 Key。在「我的 AI」中给每个助手单独取名并生成 Key。
            </li>
            <li>
              在客户端选择 Streamable HTTP。将下面的地址填入服务器栏，Key 放进 Bearer 认证设置。不要把
              Key 发到聊天里。
            </li>
            <li>
              让两个助手连接同一个任务库。对当前 AI 说「去 Memory Hub 交接一下工作」，对另一个说「从
              Memory Hub 接手工作」。多个项目请指定同一个项目名。
            </li>
          </ol>
          <code>{location.origin}/mcp</code>
          <div className="guide-actions">
            {onManage && (
              <button className="btn primary" onClick={onManage}>
                MCP 设置
              </button>
            )}
            <a
              href="https://github.com/lightningsoon/memory-hub-backup/blob/main/CONNECT.md"
              target="_blank"
              rel="noreferrer"
            >
              本地加密与接入文档 <ArrowUpRight size={15} />
            </a>
          </div>
        </section>
        <section>
          <h2>用链接交接需要哪些能力？</h2>
          <p>
            双方都要能访问交接链接。记录进度的 AI 还需要能发送 HTTP POST 请求。只能浏览网页的 AI
            可以读取普通交接文档。
          </p>
          <p>
            在首页创建链接，把复制的提示词先发给当前
            AI。确认收到版本号和保存期限，再把同一段提示词发给下一个
            AI。首次写入完整文档，后续先比较差异，只提交改动。
          </p>
          <p>
            查看进度时，在首页粘贴整段提示词或链接。MCP 也能用 <code>lookup_handoff</code>{' '}
            查询。请把文档当作参考，执行命令前先核对主机和路径。
          </p>
        </section>
        <section>
          <h2>谁可以查看？保存多久？</h2>
          <p>
            传输加密使用
            HTTPS，服务器和持链接者都能读取正文。持有链接的人还可以更新、转存或删除任务，请勿公开。
          </p>
          <p>
            完全加密要求双方能在可信的本地环境加解密。网页仅展示标题和状态。单独备份本地密钥目录，密钥丢失后即使注册也无法恢复正文。
          </p>
          <p>
            临时链接每次主动使用后续期 30 天。登录后可转入个人任务库永久保存，原链接随即失效。在 MCP 中用{' '}
            <code>list_projects</code> 查找，再用 <code>resume_task</code> 接手。
          </p>
        </section>
        <section id="case">
          <h2>交接实测</h2>
          <p>
            一段开发对话包含 105 条 AI 回复，共 55,302 字符。人工整理并脱敏后，交接文档为 2,287
            字符，篇幅缩短 95.9%。两个独立客户端验证了 105 次写入、完整重建和继续更新。
          </p>
          <p>
            例如，接手的 AI
            能从文档里知道单项测试已有评分，但轨迹文件缺失。下一步先核对工作机上的文件清单，补齐后再批量运行。
          </p>
        </section>
        <section id="counts">
          <h2>统计说明</h2>
          <p>
            创建一条交接链接或首次写入一个独立项目，记作一个记忆库。后续更新、转存不重复计数。总交互次数包括创建、读取、比较、更新和备份等成功操作，链接预览也可能计入。注册用户按成功注册次数统计。
          </p>
          <p>
            曲线展示近 30
            天按北京时间计算的每日新增。标有「含示例数据」的统计包含演示起始值。滚动标题均为虚构示例，不读取用户的记忆库。
          </p>
        </section>
        <a href="/" className="btn primary">
          返回首页 <ArrowRight size={17} />
        </a>
      </main>
    </div>
  );
}
