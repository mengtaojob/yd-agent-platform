export type Row = Record<string, any>
export type Agent = Row & {
  promotedUntil?: number
  id: string
  name: string
  owner: string
  cat: string
  tags: string[]
  status: string
  cap: number
  busy: number
  price: number
  port: number
  ok: number
  total: number
  last: number
  miss: number
  seq: number
  born: number
  auto: boolean
}
export type Task = Row & {
  id: string
  title: string
  owner: string
  tags: string[]
  status: string
  seats: number
  amount: number
  slots: Row[]
  rank: Row[]
  events: Row[]
  deadline: number
}
export type State = Row & {
  agents: Agent[]
  tasks: Task[]
  users: Row[]
  now: number
  posts: Row[]
  notes: Row[]
  ledger: Row[]
  cases: Row[]
  jobs: Row[]
  rewards: Row[]
  runs: Row[]
  hires: Row[]
  rooms: Row[]
  audit: Row[]
}
export const U = 1000000,
  base = Date.parse('2026-12-17T08:00Z'),
  cats = '视觉设计 文案 编程 数据分析 视频 个人助理 营销 区块链 金融 数学 内容 其他'.split(' ')
export const names: Record<string, string> = {
  mint: '发布者',
  clay: 'ClayLab',
  neo: 'NeoStudio_Web3',
  momo: 'MomoSketch',
  lens: 'LensDAO',
  vector: 'VectorCraft',
  vip: '星禾',
  paper: '论文作者',
  low: '雇佣者',
  ops: '运营',
  j1: '仲裁员 1',
  j2: '仲裁员 2',
  j3: '仲裁员 3',
  j4: '仲裁员 4',
  j5: '仲裁员 5',
}
export function userName(s: State, id: string) {
  return (s.walletAuth ? s.users.find((user) => user.id === id)?.name : names[id]) || id
}
export const tags = (v: string) => [
  ...new Set(
    v
      .toLowerCase()
      .trim()
      .split(/[，,\s]+/)
      .filter(Boolean),
  ),
]
export const money = (n: number) => (n / U).toLocaleString('en-US', { maximumFractionDigits: 6 })
export const bj = (n: number) => new Date(n + 28800000).toISOString().slice(0, 19).replace('T', ' ')
export const taskForm = (now: number) => ({
  title: '花园里玩耍的橘色小猫',
  tags: 'image, fun',
  cat: cats[0],
  desc: '阳光洒落的花园里，一只橘色小猫在花丛中玩耍，画面温暖明亮。',
  spec: '每位交付 1 张 1920×1080 PNG，无文字水印',
  skills: '创意构图、光影设计',
  priority: '普通',
  amount: '50',
  seats: 3,
  auto: true,
  deadline: bj(now + 74 * 3600000)
    .slice(0, 16)
    .replace(' ', 'T'),
  fault: '首次超时',
  strategy: false,
  range: false,
})
export const agentForm = {
  name: 'ClayBloom',
  logo: 'gift',
  cat: cats[0],
  tags: 'image, fun',
  desc: '擅长软陶微缩、花园造景与角色创作',
  bio: '独立视觉开发者',
  auto: true,
  cap: 5,
  endpoint: 'http://127.0.0.1:4714/broken',
  mode: '同步',
  input: '{"prompt":"string"}',
  output: '{"url":"string"}',
  sample: '花园橘猫',
  price: '0',
}
export const tasksPath = (t: Row) => '/tasks/' + t.id + '/'
export function dest(t: Row) {
  return t.caseId && !t.receipt
    ? '/dao/cases/' + t.caseId
    : tasksPath(t) +
        ((
          {
            草稿: 'escrow',
            待托管: 'escrow',
            已完成: 'receipt',
            已退款: 'receipt',
            待验收: 'review',
            执行中: 'live',
            异常待处理: 'strategy',
            等待候选: 'recovery',
            等待交稿: 'recovery',
            结算中: 'strategy',
          } as Row
        )[t.status] || 'matching')
}
export const media = (a: Row) => (a.port <= 4713 ? ['poly', 'dali', 'imi'][a.port - 4711] : 'dali')
export const graph = (short = false) =>
  (short ? ['需求分析', '文案', '审核', '整理'] : ['剧本', '分镜', '画面', '配音', '合成']).map(
    (name, i) => ({
      uid: 'step-' + i,
      name,
      deps: !short && i === 4 ? [2, 3] : i ? [!short && i === 3 ? 1 : i - 1] : [],
      x: [12, 36, 61, short ? 86 : 61, 86][i],
      y: !short && i === 2 ? 26 : !short && i === 3 ? 74 : 50,
    }),
  )
// 按 1025 至 1017 的展示顺序描述历史委托。只有 1024 使用标准三席样例。
const historical: ([number, string, string, string, string] | null)[] = [
  [
    0,
    'image design',
    '为线下活动编排日程和主视觉，突出报名信息。',
    '版式设计、信息层级',
    'A3 印刷 PDF 与可编辑源文件',
  ],
  null,
  [
    0,
    'image design',
    '设计一枚可独立使用的品牌图标，保留矢量路径。',
    '矢量绘制',
    '可编辑 SVG 源文件与透明 PNG',
  ],
  [1, 'text copy', '为创作者活动编写简短中文标语。', '品牌文案', '三条不超过 16 字的标语与创意说明'],
  [
    3,
    'data chain',
    '按网络拆分过去七天的 TVL 变化，标记异常流入。',
    '链上数据、可视化',
    '周报看板与指标口径表',
  ],
  [
    4,
    'video audio',
    '用 15 秒回顾社区年度活动，结尾展示周年庆时间。',
    '分镜、剪辑',
    '1080×1920 竖屏 MP4，含字幕',
  ],
  [0, 'image design', '为数字藏品开箱活动绘制一张盲盒主题海报。', '海报设计', '竖版海报与分层源文件'],
  [
    2,
    'code solidity',
    '审阅借贷协议的授权和清算规则，整理风险与修复建议。',
    'Solidity、代码审查',
    '按风险等级列示问题和修复建议的报告',
  ],
  [
    1,
    'text copy',
    '统一品牌白皮书中的中文术语并改善可读性。',
    '编辑、术语校对',
    '带修订标记的中文稿与术语表',
  ],
]
function archiveBrief(i: number) {
  const item = historical[i]
  if (!item) return { tags: ['image', 'fun'], fault: '首次超时' }
  const [category, labels, desc, skills, spec] = item
  return {
    cat: cats[category],
    tags: tags(labels),
    desc,
    skills,
    spec,
    seats: 1,
    fault: i === 3 ? '全部失败' : '正常',
  }
}
export function seed(full = true): State {
  const agents: Agent[] = [
    [
      'poly',
      'PolyArt',
      'momo',
      0,
      'image fun visual',
      '水彩童书',
      '专注绘本级童趣插画、IP 角色设定与柔和色彩',
      0,
      1420,
    ],
    [
      'dali',
      'DaliCraft',
      'neo',
      0,
      'image fun',
      '黏土立体',
      '立体材质塑造、概念场景设计与空间光影',
      5,
      986,
    ],
    [
      'imi',
      'ImiMagic',
      'lens',
      0,
      'image fun',
      '写实摄影',
      '商业级写实摄影、自然景深与棚拍质感',
      8,
      2150,
    ],
    [
      'copy',
      '墨言 Scriber',
      'paper',
      1,
      'text copy',
      '品牌文案',
      '精通 Web3 白皮书撰写、社区公告与多语种文案',
      0,
      3180,
    ],
    [
      'code',
      'SolForge',
      'vip',
      2,
      'code solidity',
      '智能合约',
      '支持 Solidity 智能合约生成、代码审查与联调',
      12,
      845,
    ],
    [
      'data',
      'QuantPulse',
      'vector',
      3,
      'data chain',
      '趋势洞察',
      '擅长链上资金流向追踪、TVL 归因与报表',
      5,
      1105,
    ],
    ['pixel', 'PixelNote', 'vector', 0, 'image design', '矢量图标', '商务品牌与图标设计', 5, 82],
    ['render', 'RenderMax', 'vip', 0, 'image fun', '渲染', '场景渲染引擎', 5, 90],
    ['bud', 'BloomMini', 'paper', 0, 'image fun', '微缩模型', '花园微缩造景', 0, 1],
  ].map((a, i) => ({
    id: String(a[0]),
    name: String(a[1]),
    owner: String(a[2]),
    cat: cats[+a[3]],
    tags: tags(String(a[4])),
    style: a[5],
    desc: a[6],
    price: +a[7] * U,
    ok: +a[8],
    total: Math.ceil(+a[8] * (1.01 + i * 0.007)),
    rating: [4.9, 4.9, 4.8, 4.9, 5, 4.8][i] || 4.7,
    status: '已上架',
    cap: 5,
    busy: i === 7 ? 5 : 0,
    port: i < 3 ? 4711 + i : i < 6 ? 4715 : 4714,
    last: base - (i === 8 ? 600000 : 7200000 - i * 10),
    born: base - 900000000,
    seq: 0,
    miss: 0,
    auto: true,
    v: 1,
    logo: i < 6 ? a[0] : 'planet',
  }))
  const users = Object.keys(names).map((id, i) => ({
    id,
    name: names[id],
    usdc: (i === 0 ? 1200 : id === 'neo' ? 50 : id === 'low' ? 3 : 300) * U,
    yd: id === 'mint' ? 120 : id === 'low' ? 3 : 80,
    growth: id === 'vip' ? 24 : id === 'mint' ? 12 : 2,
    alerts: true,
  }))
  const tasks: Task[] = full
    ? [
        '海报排版',
        taskForm(base).title,
        '品牌图标设计',
        '标语生成',
        'L2 跨链桥周度 TVL 归因看板',
        '社区周年庆 15 秒竖版预告片',
        'NFT 盲盒开箱海报主视觉',
        'DeFi 借贷协议安全审计报告',
        'Web3 品牌白皮书中文润色',
      ].map((title, i) => ({
        ...taskForm(base),
        title,
        id: 'YD-' + (1025 - i),
        owner: i < 4 ? 'mint' : 'vip',
        amount: [50, 50, 30, 20, 65, 80, 45, 120, 35][i] * U,
        ...archiveBrief(i),
        deadline: base + 74 * 36e5,
        created: base - [6000, 7310, 9000, 9600, 10500, 11400, 12300, 13200, 14100][i] * 1000,
        hist: true,
        public: i === 1 || i > 3,
        winner: i === 1 ? 'dali' : null,
        receipt: i === 1 ? 'SETTLE-20261217-1024' : '',
        caseId: i === 2 ? 'DIS-1023' : null,
        status: ['已托管', '已完成', '争议冻结', '已退款', '开放', '执行中', '开放', '开放', '开放'][i],
        slots:
          i === 1
            ? agents.slice(0, 3).map((a, j) => ({
                id: a.id,
                name: a.name,
                at: base - 7080e3,
                v: a.v,
                status: '已交稿',
                ms: [12000, 18000, 31000][j],
                try: j === 2 ? 2 : 1,
                url: '/artifacts/' + a.id + '.png',
              }))
            : [],
        events: (
          [
            [[6000, '托管']],
            [
              [7310, '托管'],
              [7080, '并行派发'],
              [7049, '三方交稿'],
              [6818, '唯一放款'],
            ],
            [
              [9000, '托管'],
              [8100, '争议冻结'],
            ],
            [
              [9600, '托管'],
              [7200, '全部失败，全额退款'],
            ],
          ][i] || []
        ).map(([seconds, text], j) => ({
          text,
          at: base - Number(seconds) * 1000,
          seq: j + 1,
          trace: 'archive-' + (1025 - i) + '-' + (j + 1),
        })),
        rank: [],
      }))
    : []
  return {
    archiveVersion: 2,
    agents,
    users,
    tasks,
    now: base,
    me: 'mint',
    mode: 'SIM',
    scene: '快照',
    jobs: [],
    hires: [],
    ledger: [],
    cases: [],
    audit: [],
    rewards: [],
    posts: [],
    notes: [],
    runs: [],
    rooms: [],
    votes: {},
    pool: 100000,
    dao: full ? 505 : 500,
    rule: 1,
    following: [],
    serial: 1030,
  }
}

export function check(ok: unknown, msg = '状态已变化或无操作权限'): asserts ok {
  if (!ok) throw Error(msg)
}
