import { useState, useEffect } from 'react';
import { ArrowRight, ChartNoAxesCombined, ChevronDown } from 'lucide-react';
import './usage.css';
const metrics = [
  ['memories', '记忆写入', '#6046df'],
  ['interactions', '交互次数', '#137c85'],
  ['registrations', '注册用户', '#bb5725'],
] as const;
type Counts = Record<(typeof metrics)[number][0], number>;
type Summary = { total: Counts; series: { date: string; counts: Counts | null }[] };
const fmt = (n: number) => n.toLocaleString('zh-CN');
function Trends({ data }: { data: Summary }) {
  const [index, select] = useState(29);
  const rows = data.series;
  const date = (i: number) => rows[i].date.slice(5).replace('-', '/');
  return (
    <section className="trends" aria-label="本站使用统计" onPointerLeave={() => select(29)}>
      <div className="trendhead">
        <strong>
          <ChartNoAxesCombined size={19} /> 本站累计
        </strong>
        <span>近 30 天 · 每日新增</span>
      </div>
      <div className="trendgrid">
        {metrics.map(([key, label, color]) => {
          const points = rows.map((r) => r.counts?.[key]);
          const max = Math.max(1, ...points.map((n) => n ?? 0));
          const y = (i: number) => 52 - ((points[i] ?? 0) * 45) / max;
          const path = points
            .map((v, i) => (v == null ? '' : i * 7 + ',' + y(i)))
            .filter(Boolean)
            .join(' ');
          const value = points[index];
          return (
            <div key={key} className="trenditem">
              <span>{label}</span>
              <b>{fmt(data.total[key])}</b>
              <svg
                viewBox="-4 0 211 60"
                preserveAspectRatio="none"
                role="img"
                aria-label={label + '近 30 天趋势'}
                onPointerMove={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  select(
                    Math.max(
                      0,
                      Math.min(29, Math.round((((e.clientX - r.left) / r.width) * 211 - 4) / 7)),
                    ),
                  );
                }}
              >
                <path d="M0 52 H203 M0 29 H203 M0 6 H203" stroke="#e8e8f4" strokeDasharray="3 4" />
                <polyline
                  points={path}
                  stroke={color}
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx={203} cy={y(29)} r="3" fill={color} />
                {value != null && (
                  <>
                    <path d={`M${index * 7} 5 V52`} stroke={color} opacity=".28" />
                    <circle cx={index * 7} cy={y(index)} r="3.3" fill={color} />
                  </>
                )}
              </svg>
              <small>
                {date(index)} {value == null ? '未采集' : fmt(value)}
              </small>
            </div>
          );
        })}
      </div>
      <div className="trendrange">
        <span>{date(0)}</span>
        <input
          type="range"
          min="0"
          max="29"
          value={index}
          aria-label="选择统计日期"
          aria-valuetext={rows[index].date}
          onChange={(e) => select(+e.target.value)}
        />
        <span>今天</span>
      </div>
      <details>
        <summary>统计说明</summary>
        按北京时间统计，启用前的日期留空。记忆写入包括首次写入和内容更新，同一任务可写入多次。交互包括创建、打开、复用、比较、读写、备份和转存等成功操作，链接预览也可能触发打开。注册用户按成功注册的账号计数。每个实例独立累计。
      </details>
    </section>
  );
}
export default function Usage() {
  const [data, set] = useState<Summary | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    function refresh() {
      if (!document.hidden)
        fetch('/api/usage', { signal: ctrl.signal, credentials: 'omit' })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.series?.length === 30) set(d);
          })
          .catch(() => {});
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      ctrl.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return (
    <div className="below">
      <details className="example">
        <summary>
          <span className="case-tag">交接实测</span>
          <strong>聊了上百条，换个窗口怎么接着做？</strong>
          <ChevronDown size={18} />
        </summary>
        <div className="casebody">
          <div className="caseflow">
            <b>105 条答复</b>
            <ArrowRight />
            <b>4,855 字节</b>
            <ArrowRight />
            <b>新窗口续写</b>
          </div>
          <p>
            一个开发项目的单项测试已经出分，执行轨迹却丢了。如果只交接一句“测试成功”，接手方很容易直接启动批量任务。
          </p>
          <blockquote>
            <b>交给下个窗口的关键判断</b>
            <p>
              评分有效，验收仍未通过。先比对工作机上生成和回收的文件清单，查清轨迹丢在哪一步。修复后只重跑这一项，确认轨迹、交付物和评分齐全，再考虑批量运行。
            </p>
          </blockquote>
          <p>
            本地测试从真实对话提取主题索引，人工整理关键结论，替换机器和路径。一个客户端分 105
            次写入，另一个只拿链接，按版本重建的文档与原文逐字节一致。预览差异后成功续写，旧版本提交被拒绝。
          </p>
          <small>
            本次验证了两个独立客户端之间的读写和版本一致性。单份文档上限 64
            KiB，较长项目建议按模块交接，源代码保留在仓库中。
          </small>
        </div>
      </details>
      {data && <Trends data={data} />}
    </div>
  );
}
