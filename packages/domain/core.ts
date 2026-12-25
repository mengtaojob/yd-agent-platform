import { randomUUID } from 'node:crypto'
import { seed, base, type State, type Task, type Row } from './model'
import { check } from './model'
export { check }
// 钱包登录用户共享的业务场景，由主 API 初始化和读取。
export const walletScene = '钱包账户'
/** 校验必填字符串 v 的原始长度不超过 n，再返回去除首尾空白的文本。 */
export function str(v: any, n = 280): string {
  check(typeof v === 'string' && v.trim() && v.length <= n, '请检查必填内容或长度')
  return v.trim()
}
/** 从场景状态 s 按用户 ID id 取用户，找不到时抛出业务错误。 */
export function get(s: State, id: string) {
  const u = s.users.find((x) => x.id === id)
  check(u, '用户不存在')
  return u
}
/** 判断状态 s 中的用户 id 是否有运营权限，钱包模式按配置的钱包名单判断。 */
export function isOperator(s: State, id: string) {
  if (!s.walletAuth) return id === 'ops'
  const address = s.users.find((user) => user.id === id)?.walletAddress
  return typeof address === 'string' &&
    (process.env.YD_OPERATOR_WALLETS || '').split(',').some((value) => value.trim().toLowerCase() === address.toLowerCase())
}
/** 向状态 s 写入用户 user 的通知，kind 为分类，title 为标题，url 为跳转路径。 */
export function note(s: State, user: string, kind: string, title: string, url: string) {
  if (kind !== '社区' || get(s, user).alerts)
    s.notes.unshift({ user, kind, title, url, id: randomUUID(), at: s.now, read: false })
}
/** 按状态 s 的业务时间记录操作说明 text，并生成追踪号。 */
export function audit(s: State, text: string) {
  s.audit.push({ text, at: s.now, trace: randomUUID() })
}
/** 给场景 s 的任务 t 追加时间线 text；传入 status 时同步更新任务状态。 */
export function event(s: State, t: Task, text: string, status?: string) {
  if (status) t.status = status
  t.events.push({
    text,
    at: s.now,
    rev: s.rev + 1,
    rule: t.rule,
    policy: t.policy?.version,
    status: t.status,
    seq: t.events.length + 1,
    trace: randomUUID(),
  })
}
/** 给状态 s 添加 Worker 作业。type 为作业类型，data 提供业务键和载荷，delay 为延迟毫秒数。 */
export function enqueue(s: State, type: string, data: Row, delay = 0) {
  const key = [type, data.id, data.i, data.agent, data.try, data.v, data.token]
    .filter((x) => x != null)
    .join(':')
  if (!s.jobs.some((x) => x.key === key))
    s.jobs.push({
      key,
      type,
      ...data,
      due: Date.now() + delay,
      status: delay ? '待重试' : '等待',
      delivery: 0,
      lease: 0,
    })
}
/** 为场景名 scene 生成初始状态，由 db.read 首次加载或 db.reset 重置时调用。 */
export function initial(scene: string): State {
  const full = scene === '快照',
    s = seed(full)
  s.scene = scene
  s.mode = scene === '本机链' ? 'EVM' : 'SIM'
  s.rev = 1
  s.speed = 0
  s.epoch = Date.now()
  s.moves = []
  s.seq = 0
  s.generation = randomUUID().slice(0, 8)
  s.rooms = ['论文写作', '视觉设计', '编程开发'].map((name, i) => ({
    id: ['paper', 'art', 'code'][i],
    name,
    seats: [
      ['paper', 'j1', 'j2'],
      ['momo', 'lens', 'vector', 'neo'],
      ['vip', 'j3'],
    ][i],
    queue: [],
    chat: [],
  }))
  for (const u of s.users) {
    u.guests = []
    u.settled = Array.from({ length: u.growth }, (_, i) => 'archive-' + i)
    u.flags = []
  }
  s.agents.slice(3, 6).forEach((a, i) => {
    a.sampleText = [
      '让每一次链上协作，都从清晰可读的价值叙事开始。',
      'function settleBounty(uint256 id) external onlyEscrow',
      '7 日 TVL 追踪样本  18.0 → 21.3 M',
    ][i]
  })
  s.posts = [
    '用 DaliCraft 做一只黏土橘猫',
    'PolyArt 水彩童书风格，如何保持笔触透气感',
    '关于 YIP-007 超时重试上限的讨论',
  ].map((text, i) => ({
    text,
    id: ['cat', 'water', 'dao'][i],
    owner: ['neo', 'momo', 'ops'][i],
    topic: ['作品分享', '水彩教程', 'DAO治理'][i],
    agent: ['dali', 'poly'][i],
    url: ['/dali.webp', '/poly.webp'][i],
    base: [36, 24, 19][i],
    likes: [],
    saved: [],
    comments: i
      ? []
      : [
          { user: 'momo', text: '花园的逆光和黏土质感很自然。' },
          { user: 'lens', text: '喜欢前景花丛的虚化。' },
        ],
  }))
  if (full) {
    const [, cat, icon] = s.tasks
    cat.rank = ['poly', 'dali', 'imi', 'bud', 'pixel', 'render'].map((id, i) => ({
      id,
      score: [84, 80, 77, 74][i],
      result: i < 3 ? '获派' : i === 3 ? '候补' : '剔除',
      reason: ['', '', '', '历史候补', '缺 fun', '无余量'][i],
      tags: s.agents.find((a) => a.id === id)?.tags.join(', '),
    }))
    cat.strategy = true
    cat.vault = '已足额赎回'
    s.cases.push({
      id: 'DIS-1023',
      task: icon.id,
      author: 'vector',
      owner: 'mint',
      jury: ['j1', 'j2', 'j3', 'j4', 'j5'],
      round: 1,
      amount: icon.amount,
      proofs: ['发布者 · SVG 嵌入位图，缺可编辑路径', '作者 · 已提交 PNG 与 SVG 文件'],
      spec: icon.spec,
      votes: { j1: 0, j2: 0, j3: 1 },
      until: base + 48 * 36e5,
      status: '争议冻结',
      hist: true,
    })
    for (const [i, t] of s.tasks.slice(0, 4).entries()) {
      t.lockId = 'SIM-历史-' + t.id
      if (i === 3) t.receipt = 'SIM-退款-1022'
      function line(from: string, to: string, kind: string, at: number, n = t.amount, coin = 'USDC') {
        s.ledger.push({
          id: t.id,
          n,
          from,
          to,
          coin,
          kind,
          at,
          tx: kind === '托管' ? t.lockId : kind === '争议费' ? 'SIM-争议费-DIS-1023' : t.receipt,
          seq: s.ledger.length + 1,
        })
      }
      line('mint', t.id, '托管', t.created)
      if (i === 1) line(t.id, 'neo', '放款', base - 6818e3)
      if (i === 2) line('mint', 'dao', '争议费', base - 8100e3, 5, 'YD')
      if (i === 3) line(t.id, 'mint', '退款', base - 7200e3)
    }
    s.rewards.push(
      { user: 'mint', key: '任务 YD-1024', amount: 10, status: '待领取' },
      { user: 'neo', key: '上架 dali', amount: 20, status: '待领取' },
    )
    ;[
      '作品推荐 · Neo Studio 发布了新动态',
      'YIP-007 投票提醒',
      '历史事件 · YD-1024 结算放款完成',
      '历史事件 · YD-1024 已交稿',
      '历史事件 · 争议冻结 DIS-1023',
    ].forEach((title, i) => {
      s.notes.push({
        id: String(i),
        title,
        user: 'mint',
        kind: ['社区', '治理', '资金', '任务', '资金'][i],
        read: i > 2,
        at: base - [2400, 3600, 6818, 7049, 8100][i] * 1000,
        url: [
          '/community/posts/cat',
          '/dao',
          '/tasks/YD-1024/receipt',
          '/tasks/YD-1024/review',
          '/dao/cases/DIS-1023',
        ][i],
      })
    })
  }
  if (scene === walletScene) {
    s.walletAuth = true
    s.me = ''
    s.now = s.epoch
    s.speed = 1
    s.agents = []
    s.users = []
    s.posts = []
    s.rooms = s.rooms.map((room) => ({ ...room, seats: [] }))
  }
  s.reserve = 1000000 - s.pool - s.dao - s.users.reduce((n, u) => n + u.yd, 0)
  return s
}
/** 为用户 me 从状态 s 生成可见快照，disconnected 标记演示内置钱包已断开。 */
export function snapshot(s: State, me: string, disconnected = false): State {
  const u = get(s, me),
    mine = (x: Row) => x.user === me,
    ops = isOperator(s, me)
  // 未上架的测试服务不能借候选快照公开。公开任务只展示进度，原稿由作者主动分享。
  const visible = new Set(
    s.agents.filter((a) => a.status === '已上架' || a.owner === me).map((a) => a.id),
  )
  // rows 是候选明细，保留可见 Agent 及实际获派者。
  const filterRank = (rows: Row[]) => rows.filter((x) => visible.has(x.id) || x.result === '获派')
  const tasks = s.tasks
    .filter(
      (t) =>
        t.public ||
        t.owner === me ||
        t.slots.some((x) => s.agents.find((a) => a.id === x.id)?.owner === me),
    )
    .map((t) => {
      const c = s.cases.find((c) => c.task === t.id)
      return {
        ...t,
        rank: filterRank(t.rank),
        previousRanks: t.previousRanks?.map((r: Row) => ({ ...r, rows: filterRank(r.rows) })),
        replacements: t.replacements?.map(filterRank),
        feedback:
          t.owner === me || s.agents.find((a) => a.id === t.winner)?.owner === me
            ? t.feedback
            : undefined,
        file: t.owner === me ? t.file : undefined,
        slots: t.slots.map((x) => {
          const allowed =
            t.hist ||
            t.owner === me ||
            s.agents.find((a) => a.id === x.id)?.owner === me ||
            (c?.choice === x.id && c?.jury.includes(me)) ||
            s.posts.some((p) => p.work === t.id && p.agent === x.id)
          if (allowed) return x
          return { ...x, hidden: !!(x.url || x.text), url: undefined, text: undefined }
        }),
      }
    })
  const ids = new Set(tasks.map((t) => t.id))
  return {
    ...s,
    me,
    disconnected,
    operator: ops,
    address: u.walletAddress || s.addresses?.[me] || 'SIM-' + me,
    addresses: undefined,
    secret: undefined,
    moves: [],
    users: s.users.map((x) => (x === u ? x : { id: x.id, name: x.name })),
    visiting: s.users.filter((x) => x.guests.includes(me)).map((x) => x.id),
    cases: s.cases.filter((c) => !s.walletAuth || [c.owner, c.author, ...c.jury].includes(me)).map((c) =>
      c.hist || [c.owner, c.author, ...c.jury].includes(me)
        ? c
        : { ...c, proofs: ['案件材料仅当事双方和本案仲裁员可见'] },
    ),
    serviceControls: ops
      ? s.agents
          .filter((a) => a.owner !== me && ['已上架', '离线', '已暂停', '受限'].includes(a.status))
          .map(({ id, name, v, status, restriction }) => ({ id, name, v, status, restriction }))
      : [],
    pendingReviews: ops
      ? s.agents
          .filter((a) => a.status === '待人工复核')
          .map(({ id, name, v, rounds, cat, tags }) => ({ id, name, v, rounds, cat, tags }))
      : [],
    jobs: ops ? s.jobs.map(({ q, prompt, ...job }) => job) : [],
    audit: ops ? s.audit : [],
    runs: s.runs.filter(mine),
    tasks,
    agents: s.agents
      .filter(
        (a) =>
          a.status === '已上架' ||
          a.owner === me ||
          tasks.some((t) => t.slots.some((x) => x.id === a.id) || t.rank.some((x) => x.id === a.id)) ||
          s.hires.some((h) => mine(h) && h.id === a.id),
      )
      .map((a) =>
        a.owner === me
          ? a
          : {
              ...a,
              endpoint: undefined,
              archive: undefined,
              rounds: undefined,
              review: undefined,
              restriction: undefined,
              sample: undefined,
              input: undefined,
              output: undefined,
            },
      ),
    posts: s.posts.map((p) => ({
      ...p,
      savedCount: p.saved.length,
      saved: p.saved.filter((id: string) => id === me),
    })),
    hires: s.hires
      .filter(mine)
      .map((h) => ({ ...h, free: s.agents.find((a) => a.id === h.id)?.price === 0 })),
    ledger: s.ledger
      .filter(
        (r) =>
          r.from === me ||
          r.to === me ||
          (ids.has(r.id) && tasks.some((t) => t.id === r.id && t.owner === me)),
      )
      .sort((a, b) => b.at - a.at || b.seq - a.seq),
    notes: s.notes.filter(mine),
    rewards: s.rewards.filter(mine),
    rooms: s.rooms.map((r) => ({
      ...r,
      queue: r.queue.filter((x: string) => x === me),
      chat: r.seats.includes(me) ? r.chat : [],
    })),
  }
}
