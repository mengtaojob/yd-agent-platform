import { baseline } from './policy'
import { randomUUID, createHash } from 'node:crypto'
import { isOperator, get, event, enqueue, check, note, str } from './core'
import { U, bj, type State, type Row, type Task } from './model'
// s 为场景状态，模拟模式生成交易号，EVM 模式等待真实回执回填。
const reference = (s: State) =>
  s.mode === 'SIM' ? 'SIM-' + s.generation + '-' + randomUUID().slice(0, 8) : '待上链'
/** 在 EVM 场景 s 中登记链上动作 op 和业务参数 data，交给 scripts/chain.mjs 消费。 */
export function intent(s: State, op: string, data: Row) {
  if (s.mode === 'EVM') s.moves.push({ op, ...data, seq: s.ledger.length })
}
// 一行包含等额借贷双方，避免把托管、收入和余额重复加总。
/** s 为场景；id 关联业务；from/to 为账户；n 为最小单位数量；kind 为分录类型；coin 为币种。 */
function transfer(
  s: State,
  id: string,
  from: string,
  to: string,
  n: number,
  kind: string,
  coin = 'USDC',
) {
  check(Number.isSafeInteger(n) && n > 0 && from !== to, '非法转账')
  // who 是账户 ID，d 为带符号的余额变化量。
  function delta(who: string, d: number) {
    const person = s.users.find((x) => x.id === who)
    const account = person || s,
      key = person ? coin.toLowerCase() : who
    if (person || ['dao', 'pool'].includes(who)) {
      check(account[key] + d >= 0, coin + ' 余额不足')
      account[key] += d
    }
  }
  delta(from, -n)
  delta(to, n)
  const tx = reference(s)
  s.ledger.push({ seq: s.ledger.length + 1, at: s.now, n, id, from, to, kind, coin, tx })
  return tx
}
// 将简报 v 规范化后生成奖励去重指纹。
const digest = (v: string) =>
  createHash('sha256').update(v.trim().toLowerCase().replace(/\s+/g, '')).digest('hex')
const reviewWindow = 48 * 36e5
// s 为场景，c 为案件；EVM 有链上期限时按实际时间比较。
const disputeOpen = (s: State, c: Row) =>
  s.mode === 'EVM' && c.chainUntil ? Date.now() < c.chainUntil : s.now < c.until
/** 按状态 s 的奖励池可用余额依序释放排队奖励。 */
function allocate(s: State) {
  let available =
    s.pool -
    s.rewards
      .filter((r) => !r.dao && ['待领取', '预留', '冻结'].includes(r.status))
      .reduce((n, r) => n + r.amount, 0)
  for (const r of s.rewards)
    if (!r.dao && r.status === '预算排队' && r.amount <= available) {
      available -= r.amount
      r.status = r.target
    }
}
/** 为 s 中的 user 登记 amount 个 YD。key 去重，fingerprint 识别重复内容，dao 标记仲裁预算。 */
function reward(s: State, user: string, key: string, amount: number, fingerprint: string, dao = false) {
  if (s.rewards.some((r) => r.key === key)) return
  const day = bj(s.now).slice(0, 10),
    kind = key.split(' ')[0],
    target = amount === 10 ? '预留' : '待领取'
  const duplicate = s.rewards.some((r) => r.fingerprint === fingerprint && r.status !== '取消')
  const limit =
    s.rewards.filter(
      (r) =>
        r.user === user &&
        r.day === day &&
        r.kind === kind &&
        !['取消', '超限', '重复'].includes(r.status),
    ).length >= (amount === 10 ? 5 : 2)
  const r = {
    user,
    key,
    day,
    kind,
    fingerprint,
    target,
    amount,
    dao,
    status: dao ? target : duplicate ? '重复' : limit ? '超限' : '预算排队',
  }
  s.rewards.push(r)
  allocate(s)
}
/** 将场景 s 的任务 t 的奖励目标改为 value，再按预算分配。 */
function status(s: State, t: Task, value: string) {
  const r = s.rewards.find((r) => r.key === '任务 ' + t.id)
  if (!r || ['取消', '超限', '重复', '已到账'].includes(r.status)) return
  r.target = value
  if (value === '取消' || r.status !== '预算排队') r.status = value
  allocate(s)
}
/** 为场景 s 的任务 t 入队结算。choice 为获选交付的 Agent ID，省略时退款。 */
function payLater(s: State, t: Task, choice?: string) {
  check(!t.receipt && !t.payment)
  t.payment = choice || 'refund'
  event(s, t, choice ? '验收完成，等待唯一放款' : '裁决退款处理中', '结算中')
  enqueue(s, '结算', { id: t.id, refund: !choice, token: randomUUID() })
}
/** 校验任务 t 中由 choice 标识的交付席位已经交稿且带有产物。 */
function eligible(t: Task, choice: string) {
  check(
    t.slots.some((x) => x.id === choice && x.status === '已交稿' && (x.url || x.text)),
    '需选择有效交付',
  )
}
/** 为场景 s 的案件 c 保存最后一轮投票，并向参与投票的人登记仲裁奖励。 */
function closeCase(s: State, c: Row) {
  c.history.push({ ...c.votes })
  const users = new Set<string>(c.history.flatMap((v: Row) => Object.keys(v)))
  for (const who of users) reward(s, who, '仲裁 ' + c.id + ' ' + who, 1, c.id + who, true)
}
/** 将场景 s 的案件 c 标记为升级处理，并向当事人与运营通知原因 reason。 */
export function escalateCase(s: State, c: Row, reason: string) {
  c.status = '升级处理'
  c.escalation = { reason, at: s.now }
  for (const who of new Set([c.owner, c.author, 'ops']))
    note(s, who, '治理', c.id + ' · ' + reason + '，本金继续冻结', '/dao/cases/' + c.id)
}
/** 在场景 s 中将案件 c 与任务 t 推进到终审，保存触发原因 reason。 */
function finalReview(s: State, c: Row, t: Task, reason: string) {
  c.history.push(c.votes)
  c.votes = {}
  c.round++
  c.until = s.now + reviewWindow
  c.status = c.jury.length === 5 ? '投票中' : '升级处理'
  c.reviewReason = reason
  event(s, t, '进入最终复审，不重复收费', '争议冻结')
  for (const who of new Set([c.owner, c.author, ...c.jury])) {
    note(s, who, '治理', c.id + ' 进入最终复审', '/dao/cases/' + c.id)
  }
}
/** 处理场景 s 中已到期的案件 c；首轮进终审，终审超时则安排退款。 */
export function expireDispute(s: State, c: Row) {
  if (c.hist || !['投票中', '待补交', '复验中', '升级处理'].includes(c.status)) return false
  const t = s.tasks.find((task) => task.id === c.task)
  if (!t || t.receipt || t.payment) return false
  if (c.round < 2) {
    const reason =
      c.jury.length < 5 ? '合格仲裁员不足' : c.status === '投票中' ? '首轮未达到三票' : '补交或复验到期'
    finalReview(s, c, t, reason)
  } else {
    c.status = '超时退款'
    c.reviewReason = '最终期限内未形成裁决'
    payLater(s, t)
    for (const who of new Set([c.owner, c.author])) {
      note(s, who, '治理', c.id + ' 最终期限已到，将原路退还本金', '/dao/cases/' + c.id)
    }
  }
  intent(s, 'reviewTimeout', { id: t.id, user: c.owner, round: c.round, refund: c.status === '超时退款' })
  return true
}
/** 执行资金、奖励与治理动作。s 为场景，me 为操作者，op 为动作名，d 为业务载荷。 */
export function economy(s: State, me: string, op: string, d: Row): Row {
  let id = d.id,
    u = get(s, me),
    a = s.agents.find((a) => a.id === id),
    t = s.tasks.find((t) => t.id === id),
    c = s.cases.find((c) => c.id === id)
  const path = '/tasks/' + id + '/',
    token = randomUUID(),
    result = { message: '操作成功' }
  if (op === 'promoteAgent') {
    check(a && a.owner === me && a.status === '已上架', '只能推广自己已上架的 Agent')
    check((a.promotedUntil ?? 0) <= s.now, '推广尚未到期')
    transfer(s, token, me, 'pool', 10, 'Agent 推广', 'YD')
    a.promotedUntil = s.now + 24 * 36e5
    allocate(s)
    intent(s, op, { id: token, user: me, n: 10 })
    return result
  }
  // Finance 转账表单传入收款账户 to 和整数 YD 数量 amount。
  if (op === 'sendYD') {
    check(typeof d.to === 'string' && s.users.some((person) => person.id === d.to), '请选择收款账户')
    transfer(s, token, me, d.to, d.amount, 'YD 转账', 'YD')
    intent(s, op, { id: token, user: me, to: d.to, n: d.amount })
    return result
  }
  if (op === 'publish') {
    check(a && a.owner === me && ['待上架', '已暂停', '已上架', '离线'].includes(a.status))
    if (a.status === '已上架') {
      a.status = '已暂停'
      return result
    }
    check((a.rounds?.length === 3 && a.rounds.every((r: Row) => r.pass)) || !a.endpoint, '需三轮通过')
    check(!a.manual || (a.review?.pass && a.review.v === a.v), '需独立人工复核通过')
    a.firstListed ??= a.endpoint ? s.now : a.born
    for (const h of s.hires) if (h.id === id) h.free = a.price === 0
    a.status = '已上架'
    a.last = s.now
    if (a.endpoint)
      reward(
        s,
        me,
        '上架 ' + a.id,
        20,
        digest(a.endpoint + '|' + [...a.tags].sort().join(',') + '|' + a.cat),
      )
    note(s, me, '任务', a.name + ' 已上架', '/wallet/rewards')
    return result
  }
  // Market 和工作区传入 Agent id；购买时用 price 校验现价，执行时用 q 传入提示词。
  if (op === 'hire' || op === 'use') {
    check(a && a.status === '已上架' && a.owner !== me, '请使用其他作者的在线服务')
    let h = s.hires.find((x) => x.id === id && x.user === me)
    if (op === 'hire') {
      check(d.price === a.price, '价格已变化，请重新确认')
      if (!h) {
        h = { user: me, id, count: 0, free: !a.price }
        s.hires.push(h)
      }
      if (a.price) {
        h.free = false
        h.count++
        transfer(s, id, me, a.owner, a.price, '雇佣')
        intent(s, 'hire', { user: me, to: a.owner, n: a.price, id: token })
      } else h.free = true
    } else {
      check(h && !h.pending && (a.price === 0 || h.count > 0) && a.busy < a.cap, '额度不足或服务繁忙')
      a.busy++
      h.free = a.price === 0
      h.pending = true
      enqueue(s, '调用', { user: me, id, v: a.v, token, q: str(d.q) })
    }
    return result
  }
  // Finance 奖励页按 key 领取；simulate 开启时演练领取失败。
  if (op === 'claim') {
    const r = s.rewards.find((x) => x.key === d.key && x.user === me)
    check(r?.status === '待领取', '不可重复领取')
    check(!d.simulate, '模拟领取失败，请关闭演练后重试')
    transfer(s, r.key, r.dao ? 'dao' : 'pool', me, r.amount, '领取', 'YD')
    r.status = '已到账'
    intent(s, 'reward', { id: r.key, user: me, n: r.amount, dao: r.dao })
    return result
  }
  // Finance 仲裁详情传入案件 id；q 为证据或补交文本，pass 为复验结果，i 为裁决选项。
  if (['judge', 'proof', 'revise', 'recheck'].includes(op)) {
    check(c && !c.hist)
    t = s.tasks.find((t) => t.id === c!.task)
    check(t && t.status !== '已完成' && !t.receipt)
    if (op === 'proof') {
      check(
        [c.owner, c.author].includes(me) &&
          ['投票中', '待补交', '复验中'].includes(c.status) &&
          disputeOpen(s, c),
      )
      c.proofs.push(namesafe(u) + ' · ' + str(d.q))
      return result
    }
    if (op === 'revise') {
      check(me === c.author && c.status === '待补交' && disputeOpen(s, c))
      c.proofs.push('修订 · ' + str(d.q))
      c.status = '复验中'
      note(s, c.owner, '治理', c.id + ' 已补交，请复验', '/dao/cases/' + id)
      return result
    }
    if (op === 'recheck') {
      check(
        me === c.owner &&
          c.status === '复验中' && disputeOpen(s, c) && typeof d.pass === 'boolean',
      )
      if (d.pass) {
        c.status = '支持作者'
        payLater(s, t, c.choice)
      } else {
        finalReview(s, c, t, '补交未通过复验')
      }
      intent(s, 'recheck', { id: t.id, pass: !!d.pass, user: me })
      return result
    }
    check(
      c.status === '投票中' &&
        c.jury.includes(me) &&
        c.votes[me] == null &&
        disputeOpen(s, c) &&
        (c.round === 1 ? [0, 1, 2] : [0, 1]).includes(d.i),
      '无投票权限、已投票或投票结束',
    )
    // 裁决编码与 Nexus.vote 对应：0 退款，1 支持作者，2 要求补交（仅首轮）。
    c.votes[me] = d.i
    c.proofs.push(namesafe(u) + ' · ' + str(d.q || '依据已提交的证据裁决'))
    intent(s, 'vote', { id: t.id, user: me, i: d.i })
    if (Object.values(c.votes).filter((x) => x === d.i).length >= 3) {
      c.status = ['支持退款', '支持作者', '待补交'][d.i]
      if (d.i === 2) {
        event(s, t, '限时补交，不重复收费', '待补交')
        c.until = s.now + 24 * 36e5
      } else {
        payLater(s, t, d.i === 1 ? c.choice : undefined)
      }
      for (const user of [c.owner, c.author])
        note(s, user, '治理', c.id + ' ' + c.status, '/dao/cases/' + id)
    }
    return result
  }
  check(t && !t.hist && t.owner === me, '无操作权限或历史回放只读')
  switch (op) {
    case 'authorize':
      check(
        t.status === '草稿' && t.deadline > s.now && u.usdc >= t.amount,
        '余额不足、已授权或任务过期',
      )
      event(s, t, '授权确认，未扣款', '待托管')
      intent(s, 'approve', { id, user: me, n: t.amount })
      break
    case 'revoke':
      check(t.status === '待托管')
      event(s, t, '已取消授权', '草稿')
      intent(s, 'approve', { id, user: me, n: 0 })
      break
    case 'lock': {
      check(t.status === '待托管' && !t.lockId && t.deadline > s.now, '不能重复托管或托管过期任务')
      t.rule = s.rule
      t.policy = { ...(s.policy ?? baseline) }
      t.public = true
      t.lockId = transfer(s, id, me, id, t.amount, '托管')
      event(s, t, '单笔锁定 ' + t.amount / U + ' MockUSDC', '已托管')
      if (t.strategy) {
        t.vault = '已存入'
        t.shares = t.amount
        event(s, t, 'MockYieldVault 存入本金')
      }
      intent(s, 'lock', { id, user: me, n: t.amount, strategy: t.strategy })
      reward(s, me, '任务 ' + id, 10, digest(me + t.title + t.desc + t.spec))
      if (t.auto) {
        event(s, t, '等待公平派单', '匹配中')
        enqueue(s, '匹配', { id, token })
      }
      break
    }
    case 'yield':
      check(t.strategy && t.status === '待验收' && !t.injected)
      if (s.mode === 'EVM') {
        check(s.tasks.filter((x) => x.injected).length < 100, '预注资储备已用完，仍可正常结算')
      }
      t.injected = U
      intent(s, 'inject', { id })
      event(s, t, '预注资模拟收益 1 USDC')
      break
    case 'block':
      check(t.strategy && t.status === '待验收')
      t.blocked = true
      event(s, t, '演练下一次赎回不足')
      break
    // Tasks 验收页传入任务 id 和获选席位的 Agent ID choice。
    case 'accept':
      check(t.status === '待验收' && s.now <= t.reviewUntil)
      eligible(t, d.choice)
      payLater(s, t, d.choice)
      break
    case 'retryPay':
      check(t.status === '异常待处理' && !t.receipt)
      t.blocked = false
      event(s, t, '恢复后重新核验本金', '结算中')
      enqueue(s, '结算', { id, refund: t.payment === 'refund', token })
      break
    // Worker 的内部结算命令，internal 标记内部调用，refund 指定是否退回本金。
    case '_pay': {
      check(d.internal && t.status === '结算中' && !t.receipt)
      if (t.strategy && t.shares) {
        if (t.blocked) {
          t.vault = '赎回差额 1 USDC · 未支付'
          event(s, t, '赎回失败，未支付', '异常待处理')
          break
        }
        t.shares = 0
        t.vault = '已足额赎回'
        event(s, t, '赎回足额，份额归零')
        if (t.injected) {
          t.gain = t.injected
          transfer(s, id, 'vault', me, t.gain, '策略收益')
        }
      }
      const refund = d.refund || t.payment === 'refund'
      if (!refund) eligible(t, t.payment)
      const author = refund ? me : s.agents.find((a) => a.id === t!.payment)?.owner
      check(author && (refund || author !== me), '收款人无效')
      check(!s.ledger.some((r) => r.id === id && r.from === id), '本金已支付')
      t.receipt = transfer(s, id, id, author, t.amount, refund ? '退款' : '放款')
      intent(s, 'settle', {
        id,
        user: me,
        to: author,
        refund,
        authors: [
          ...new Set(
            t.slots
              .filter((x) => x.url || x.text)
              .map((x) => s.agents.find((a) => a.id === x.id)!.owner),
          ),
        ],
      })
      // 仅在产生终态本金流水时发放仲裁资格。链模式会等 Closed 事件确认后一起可见。
      if (t.caseId) {
        const dispute = s.cases.find((c) => c.id === t!.caseId)!
        closeCase(s, dispute)
        dispute.executed = s.now
        for (const who of new Set(
          dispute.history.flatMap((votes: Row) => Object.keys(votes)) as string[],
        ))
          note(s, who, '治理', dispute.id + ' 已执行，可领取 1 YD', '/wallet/rewards')
      }
      t.winner = refund ? null : t.payment
      status(s, t, refund ? '取消' : '待领取')
      event(s, t, refund ? '全额退款' : '唯一放款 @' + get(s, author).name, refund ? '已退款' : '已完成')
      note(s, me, '资金', id + ' ' + t.status + ' · ' + t.amount / U + ' USDC', path + 'receipt')
      if (!refund) {
        u.settled = [...new Set([...u.settled, id])]
        u.growth = u.settled.length
        note(s, author, '资金', id + ' 入选 · 收到 ' + t.amount / U + ' USDC', path + 'receipt')
      }
      break
    }
    // Tasks 验收页传入任务 id、争议席位 choice、理由 reason 和证据 proof。
    case 'dispute': {
      if (t.caseId) return { url: '/dao/cases/' + t.caseId, id: t.caseId }
      check(t.status === '待验收' && s.now <= t.reviewUntil)
      eligible(t, d.choice)
      const author = s.agents.find((a) => a.id === d.choice)!.owner
      const parties = new Set([me, ...t.slots.map((x) => s.agents.find((a) => a.id === x.id)?.owner)])
      const jury = s.users
        .filter((x) => x.yd >= 50 && !parties.has(x.id) && !isOperator(s, x.id))
        .map((x) => x.id)
        .sort((a, b) => (s.walletAuth ? 0 : Number(!a.startsWith('j')) - Number(!b.startsWith('j'))) || a.localeCompare(b))
        .slice(0, 5)
      const proofs = [u.name + ' · ' + str(d.reason), str(d.proof)]
      t.caseId = 'DIS-' + id.slice(3)
      s.cases.unshift({
        id: t.caseId,
        owner: me,
        author,
        choice: d.choice,
        task: id,
        spec: t.spec,
        amount: t.amount,
        jury,
        opened: s.now,
        proofs,
        status: jury.length === 5 ? '投票中' : '升级处理',
        round: 1,
        votes: {},
        history: [],
        until: s.now + (jury.length === 5 ? reviewWindow : 0),
      })
      transfer(s, id, me, 'dao', 5, '争议费', 'YD')
      if (jury.length < 5) escalateCase(s, s.cases[0], '合格仲裁员不足')
      status(s, t, '冻结')
      event(s, t, '已缴 5 YD，冻结本金', '争议冻结')
      intent(s, 'open', {
        id,
        user: me,
        to: author,
        jury,
        authors: [...parties].filter((x) => x !== me),
      })
      note(s, author, '治理', t.caseId + ' 待举证', '/dao/cases/' + t.caseId)
      return { id: t.caseId, url: '/dao/cases/' + t.caseId }
    }
    default:
      throw Error('未识别操作')
  }
  return result
}
/** 将用户记录 u 的显示名转为字符串并限制为 24 字符。 */
function namesafe(u: Row) {
  return String(u.name).slice(0, 24)
}
