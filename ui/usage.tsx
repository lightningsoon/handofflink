import { useState, useEffect } from 'preact/hooks';
import { ChartNoAxesCombined, Folder, Pause, Play, Layers3 } from 'lucide-preact';
import './usage.css';
const metrics = [
  ['libraries', '总记忆库', '#6046df'],
  ['interactions', '总交互次数', '#137c85'],
  ['registrations', '注册用户', '#bb5725'],
] as const;
type Counts = Record<(typeof metrics)[number][0], number>;
type Summary = {
  includesExamples: boolean;
  total: Counts;
  series: { date: string; counts: Counts | null }[];
};
const fmt = (n: number) => n.toLocaleString('zh-CN');
function Trends({ data }: { data: Summary }) {
  const [index, select] = useState(29);
  const rows = data.series;
  const date = (i: number) => rows[i].date.slice(5).replace('-', '/');
  return (
    <section className="trends" aria-label="记忆库统计" onPointerLeave={() => select(29)}>
      <div className="trendhead">
        <strong>
          <ChartNoAxesCombined size={19} /> 累计数据{' '}
          {data.includesExamples && <span className="sample-label">含示例数据</span>}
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
                <path d="M0 52 H203 M0 29 H203 M0 6 H203" stroke="#e8e8f4" stroke-dasharray="3 4" />
                <polyline
                  points={path}
                  stroke={color}
                  stroke-width="2.3"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  fill="none"
                  vector-effect="non-scaling-stroke"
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
                {date(index)} · {value == null ? '未采集' : '+' + fmt(value)}
              </small>
            </div>
          );
        })}
      </div>
      <a href="/guide#counts" className="how-counted">
        统计说明
      </a>
    </section>
  );
}
export default function Usage() {
  const [data, set] = useState<Summary | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    function refresh() {
      if (!document.hidden)
        fetch('/api/usage?view=home', { signal: ctrl.signal, credentials: 'omit' })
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
      <Memories />
      {data && <Trends data={data} />}
    </div>
  );
}

// Handwritten examples only. Never populate this list from a user's library.
const titles = [
  '听力 App 离线播放',
  '京都七日行程',
  '独立站首发文案',
  '家用 NAS 备份',
  '咖啡店品牌设计',
  '季度销售复盘',
  '小说第三章改稿',
  '半马训练计划',
  '小程序支付联调',
  '新家灯光方案',
  '照片去重脚本',
  '播客第一期提纲',
  '周末山野徒步',
  '城市骑行路线',
  '绘本角色设定',
  '直播间商品排序',
  '客服知识库整理',
  '工位久坐提醒',
  '租房合同清单',
  '智能花盆原型',
  '英语口语陪练',
  '前端性能排查',
  '毕业论文图表',
  '旅行照片调色',
  '社区读书会筹备',
  '产品发布会讲稿',
  '亲子自然观察',
  '独立游戏关卡',
  '硬件采购清单',
  '家庭菜谱整理',
  '多语言网站改版',
  '跑步数据看板',
  '猫咪领养手册',
  '面试项目梳理',
  '纪录片字幕校对',
  '旧相册数字化',
  '车载导航交互',
  '儿童故事配音',
  '露营装备轻量化',
  '数字画册排版',
  '书店开业海报',
  '吉他和弦练习',
  '网页无障碍检查',
  '团队周报自动化',
  '校园地图标注',
  '年度阅读笔记',
  '集市摊位布置',
  '课程作业批改',
  '桌游规则测试',
  '建筑模型渲染',
  '电商退货分析',
  '阳台香草种植',
  '漫画分镜草稿',
  '跨端日历同步',
  '西班牙语听写',
  '展览动线规划',
  '音频降噪实验',
  '早餐菜单设计',
  '开源工具文档',
  '仓库库存盘点',
  '亲子运动会流程',
  '菜单过敏原标记',
  '博物馆语音导览',
  '搜索排序实验',
  '摄影作品集',
  '数据库慢查询',
  '绘画入门课程',
  '羽毛球训练记录',
  '邮件自动分类',
  '手工皮具打样',
  '开发环境迁移',
  '二手书交易页面',
  '城市夜景拍摄',
  '会议室预约系统',
  '诗集翻译校订',
  '钢琴练习打卡',
  '通勤时间分析',
  '品牌色彩规范',
  '周末短片剪辑',
  '问卷结果可视化',
  '旧手机数据迁移',
  '独立开发月报',
  '博物馆藏品索引',
  '面包发酵日志',
  '桌面应用签名',
  '校园社团招新',
  '线上课程字幕',
  '家庭收纳计划',
  '越野赛补给清单',
  '图标库整理',
  '实验室设备预约',
  '图书推荐算法',
  '亲子游交通安排',
  '复古相机维修笔记',
  '产品定价调研',
  '乐队排练曲目',
  '网站暗色主题',
  '新品包装打样',
  '远程协作手册',
  '小型婚礼流程',
];
const lanes = [titles.slice(0, 50), titles.slice(50)];
function Memories() {
  const [paused, setPaused] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  return (
    <section className="memories" aria-label="记忆标题示例">
      <div className="trendhead">
        <strong>
          <Layers3 size={19} /> 记忆库示例 <span className="title-count">{titles.length}</span>
        </strong>
        <button
          className="icon"
          aria-label={paused ? '播放轮播' : '暂停轮播'}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play /> : <Pause />}
        </button>
      </div>
      <div className={paused ? 'marquee paused' : 'marquee'}>
        {lanes.map((lane, index) => (
          <div className="lane" key={index}>
            {[0, 1].map((copy) => (
              <ul key={copy} aria-hidden={copy === 1}>
                {lane.map((title) => (
                  <li key={title}>
                    <Folder size={15} aria-hidden="true" />
                    {title}
                  </li>
                ))}
              </ul>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
