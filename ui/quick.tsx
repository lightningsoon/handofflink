'use client';
import Usage from './usage';
import Changes from './changes';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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
} from 'lucide-react';

type Props = {
  children: ReactNode;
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
  const [route, setRoute] = useState('');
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
  if (route === '#library') return <>{props.children}</>;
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
  const prompt = promptFor(url, secure);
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
        setDone(data.message);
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
  const library = (
    <a href="#library" className="ghost">
      <BookOpen />
      我的任务库
    </a>
  );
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
    <button className="btn dark" onClick={onLogin}>
      <UserRound />
      登录
    </button>
  );
  return (
    <div className="quick">
      <header>
        <div className="top wrap">
          <a className="logo" href="/">
            <img src="/favicon.svg" width="39" height="39" alt="" />
            Memory Hub <span>+ Backup</span>
          </a>
          <nav>
            {account ? (
              <>
                {library}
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
            {token || done ? '同一个链接，随时继续任务。' : '连接一次，之后直接告诉 AI 你要交接工作。'}
          </p>
        </section>
        {done ? (
          <div className="pad finished">
            <p role="status">{done}</p>
            <a className="btn primary" href="/">
              新建交接
            </a>
            {account && library}
          </div>
        ) : (
          <div className="pad">
            {!token ? (
              <>
                <section className="direct">
                  <div>
                    <small>当前 AI</small>
                    <p>去 Memory Hub 交接一下工作。</p>
                  </div>
                  <div>
                    <small>下一个 AI</small>
                    <p>从 Memory Hub 接手工作。</p>
                  </div>
                  <details>
                    <summary>首次连接 AI</summary>
                    <p>
                      多个支持 MCP 的 AI
                      可连接同一任务库。访客可从「我的任务库」创建临时库。在管理窗口的「我的
                      AI」中为每个助手单独命名并生成 Key，填入各自客户端的安全设置。
                    </p>
                    <p>普通交接选择 Streamable HTTP，地址如下。用 Bearer 认证，服务端能读取正文。</p>
                    <code>{location.origin}/mcp</code>
                    <p>
                      完全加密请在各端使用随包的本地连接器
                      local-mcp.mjs，并使用同一份本地密钥目录。两种连接默认分开保存。密钥丢失后，账号也无法找回正文。
                    </p>
                    <p>
                      首次交接请确认工具返回版本号。网络、权限或客户端不支持时，可以使用下方的链接方式。
                    </p>
                    <a
                      href="https://github.com/lightningsoon/memory-hub-backup/blob/main/CONNECT.md"
                      target="_blank"
                      rel="noreferrer"
                    >
                      查看接入步骤与更新设置
                    </a>
                  </details>
                </section>
                <div className="get">
                  <h2 className="fallback">也可以用链接交接</h2>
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
                    <p className="explain">
                      {!copyName && '点击下方按钮复制。'}把同一段提示词发给参与交接的 AI，当前 AI
                      记录进度，下一个 AI 接着做。
                    </p>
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
                        <textarea readOnly value={manual} onFocus={(e) => e.target.select()} />
                      </label>
                    )}
                    <details className="prompt">
                      <summary>查看提示词与链接</summary>
                      <pre className="memory">{prompt}</pre>
                      <div className="linkrow">
                        <input
                          ref={input}
                          aria-label="中转链接"
                          readOnly
                          value={url}
                          onFocus={(e) => e.target.select()}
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
              library
            ) : null}
          </div>
        )}
        <footer>
          <span>想更放心？</span>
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
        <div className="extras">
          <details className="tips">
            <summary>交接需要哪些能力？</summary>
            <p>
              创建时会自动复制链接和提示词。浏览器不允许自动复制时，请点击「复制链接和提示词」。先发给当前
              AI，首次写入整份交接文档。之后在任意对话重复使用，每次先比较差异，只更新变化的部分。
            </p>
            <p>
              每个 AI 都需要访问链接。写入方还需能发送 HTTP
              POST。完全加密要求双方能运行本地密码库，建议通过受保护的本地文件传递密钥。聊天平台和执行环境仍可能看到原文。请只使用获准的工具和网络。
            </p>
            <p>
              持有链接的人可以更新、转存或删除任务，请勿公开。线上请使用 HTTPS。本机 HTTP
              仅供本地测试，远程 AI 无法直接访问回环地址。账号保存不会备份解密密钥。
            </p>
          </details>
          {!account && !token && library}
        </div>
        {!token && <Usage />}
      </main>
    </div>
  );
}
