'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { emptySeal, isSealed, titleOf, promptFor } from '../handoff.mjs';
import {
  Copy,
  LockKeyhole,
  FileText,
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
  const [mode, setMode] = useState(true);
  const [manual, setManual] = useState('');
  const [role, setRole] = useState('send');
  const secure = revision ? isSealed(content) : mode;
  const filled = !!content && content !== emptySeal;
  const prompt = promptFor(role, url, secure);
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
        if (!filled && data.content && data.content !== emptySeal) setRole('receive');
        setContent(data.content);
      }
      if (!quiet || revision !== data.revision)
        setFeedback(
          copy
            ? '已续期'
            : action === 'create'
              ? '已创建任务交接'
              : quiet
                ? 'AI 已更新交接文档'
                : '已读取',
        );
      setExpires(data.expiresAt);
      setRevision(data.revision);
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
      setCopyName(label + '已复制');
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
      登录 / 注册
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
          <nav>{account ? library : login}</nav>
        </div>
      </header>
      <main className="sheet">
        <section className="hero">
          <span className="tag">Task handoff · 任务交接</span>
          <h1>
            换个 AI，<em>接着做。</em>
          </h1>
          <p className="subtitle">让当前 AI 写好交接文档，下一个 AI 从进度中继续。</p>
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
              <div className="get">
                <div className="choices" role="group" aria-label="交接隐私">
                  <button
                    className="choice"
                    disabled={busy}
                    aria-pressed={mode}
                    onClick={() => setMode(true)}
                  >
                    <strong>
                      <LockKeyhole />
                      完全加密
                    </strong>
                    <span>网页仅显示标题。正文由 AI 在本地加密，密钥单独保管。</span>
                  </button>
                  <button
                    className="choice"
                    disabled={busy}
                    aria-pressed={!mode}
                    onClick={() => setMode(false)}
                  >
                    <strong>
                      <FileText />
                      传输加密
                    </strong>
                    <span>需部署 HTTPS。网页、服务端和持链接者可查看正文。</span>
                  </button>
                </div>
                <button
                  className="btn primary"
                  onClick={() => run('create')}
                  disabled={busy || !enabled}
                >
                  <Link2 />
                  {!enabled ? '临时中转已关闭' : busy ? '正在生成…' : '创建任务交接'}
                </button>
                <p>无需注册。每次使用后重新保留 30 天。</p>
                {localHTTP && (
                  <p className="keyhint">本机使用 HTTP，仅供本地测试。内网共享请配置 HTTPS。</p>
                )}
              </div>
            ) : (
              <>
                <div className="line heading">
                  <strong>
                    <Link2 />
                    {secure ? '完全加密' : '网页可读'} · {filled ? '已交接' : '等待写入'}
                  </strong>
                  <a className="ghost" href="/">
                    <Plus />
                    新建交接
                  </a>
                </div>
                {revision && (
                  <>
                    <div className="stages">
                      {['send', 'receive'].map((r, i) => (
                        <button
                          key={r}
                          aria-pressed={role === r}
                          onClick={() => {
                            setRole(r);
                            setCopyName('');
                            setManual('');
                          }}
                        >
                          {i + 1}　{i ? '接手任务' : '交出任务'}
                        </button>
                      ))}
                    </div>
                    <p className="explain">
                      {role === 'send'
                        ? '发给当前 AI，让它整理背景、目标、操作位置、进度和待办。'
                        : filled
                          ? '发给下一个 AI，让它先核对工作环境，再继续完成任务。'
                          : '还没有交接文档，请先让当前 AI 写入。'}
                    </p>
                    {secure && (
                      <p className="keyhint">
                        {role === 'send'
                          ? '需要 AI 能运行可信的本地加密工具。标题请勿包含敏感信息。'
                          : '请单独提供本地密钥文件的位置。密钥丢失后，网站无法找回正文。'}
                      </p>
                    )}
                    <button
                      className="btn primary sendPrompt"
                      disabled={busy || (!filled && role === 'receive')}
                      onClick={() => copyLink(prompt, role === 'send' ? '交出提示词' : '接手提示词')}
                    >
                      <Copy />
                      {role === 'send' ? '复制交出提示词' : '复制接手提示词'} · 含链接
                    </button>
                    {copyName && (
                      <p className="copied" role="status">
                        {copyName}
                      </p>
                    )}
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
          </div>
        )}
        {!done && (
          <div className="line keep">
            <span>
              {filled
                ? '转入账号后永久保存，原链接随即失效。'
                : account
                  ? '个人任务库中的文档永久保存。'
                  : '注册账号，永久保存交接文档。'}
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
        <details className="tips">
          <summary>交接需要哪些能力？</summary>
          <p>
            把「交出任务」提示词发给第一个 AI。文档写入后，把「接手任务」提示词发给第二个
            AI。你可以随时打开链接查看交接状态。
          </p>
          <p>
            两个 AI 都需要访问链接。交出方还需能发送 HTTP
            POST。完全加密要求双方能运行本地密码库，建议通过受保护的本地文件传递密钥。聊天平台和执行环境仍可能看到原文。请只使用获准的工具和网络。
          </p>
          <p>
            线上请使用 HTTPS。本机 HTTP 仅供本地测试，远程 AI
            无法直接访问回环地址。账号保存不会备份解密密钥。
          </p>
        </details>
        <footer>
          <a
            href="https://github.com/lightningsoon/memory-hub-backup/releases/latest/download/Memory-Hub-Backup-selfhost.zip"
            referrerPolicy="no-referrer"
            target="_blank"
            rel="noreferrer"
            className="ghost"
          >
            <Download />
            GitHub 下载自托管版
          </a>
          <span>MIT · Docker</span>
        </footer>
      </main>
    </div>
  );
}
