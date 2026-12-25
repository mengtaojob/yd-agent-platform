// 主 API 全链路验收，覆盖评测、任务、结算和进程健康。
import assert from 'node:assert/strict'
import { client } from './client'
import { taskForm, base, U, agentForm, type State } from '../packages/domain/model'
import { randomUUID } from 'node:crypto'
const { api, until } = client(),
  other = client()
// who 为要切换的演示用户 ID。
const who = async (who: string) => api('switch', { who })
// 将用例标识 n 写入验收日志。
const check = async (n: string) => console.log('PASS', n)
const initial = (await api()).state
assert.equal(initial.mode, 'SIM')
assert.equal(initial.scene, '快照')
assert.equal(initial.me, 'mint')
await api('scene', { scene: '从发布开始' })
assert(process.env.YD_ISOLATED === 'yes', '仅允许在隔离测试服务运行')
await api('reset', { confirm: true })
await other.api()
await other.api('scene', { scene: '从发布开始' })
await other.api('switch', { who: 'low' })
// s 是接口快照，从中取当前用户记录。
const me = (s: State) => s.users.find((x) => x.id === s.me)!
await who('clay')
const { id: agent } = await api('register', { ...agentForm, price: 0 })
// 从快照 s 获取当前被测 Agent。
const a = (s: State) => s.agents.find((x) => x.id === agent)!
await until((s) => a(s).status === '评测失败')
assert(!(await other.api()).state.agents.some((a) => a.id === agent))
await api('publish', { id: agent }, 403)
await api('repair', { id: agent })
await until((s) => a(s).status === '待上架')
let s = (await api('publish', { id: agent })).state
assert.equal(a(s).rounds.length, 3)
assert.equal(s.rewards[0].amount, 20)
await api('publish', { id: agent })
s = (await api('publish', { id: agent })).state
assert.equal(s.rewards.length, 1)
await check('T01 T22 评测拒绝、修复、上架防重复')
await who('mint')
await api('hire', { id: agent, price: 0 })
for (let i = 0; i < 2; i++) {
  await api('use', { id: agent, q: '插图' })
  await until((s) => !s.hires[0].pending)
}
const key = randomUUID()
await Promise.all([
  api('hire', { id: 'dali', price: 5 * U }, 200, key),
  api('hire', { id: 'dali', price: 5 * U }, 200, key),
])
await api('use', { id: 'dali', q: '小猫' })
s = await until((s) => !s.hires[1].pending)
assert.equal(me(s).usdc, 1195 * U)
await api('use', { id: 'dali', q: '小猫' }, 409)
await check('T02 免费重复、付费单次、耗尽')
let i = 0
// seats 为席位数，fault 为故障场景，strategy 为收益开关，amount 为 USDC 本金。
const create = async (seats = 3, fault = '正常', strategy = false, amount = 50) => {
  const { id } = await api('save', {
    ...taskForm(base),
    title: '花园里玩耍的橘色小猫 ' + ++i,
    tags: ['image', 'fun'],
    deadline: base + 74 * 36e5,
    seats,
    fault,
    amount: amount * U,
    strategy,
  })
  assert(!(await other.api()).state.tasks.some((t) => t.id === id))
  await other.api('save', { id, amount: 1 }, 409)
  await other.api('authorize', { id }, 403)
  await api('authorize', { id })
  if (i === 1) {
    await api('revoke', { id })
    await api('authorize', { id })
  }
  await api('lock', { id })
  await api('lock', { id }, 409)
  return id
}
// 从状态 s 读取业务任务 id。
const task = (s: State, id: string) => s.tasks.find((t) => t.id === id)!
// 等待任务 id 到达预期 status。
const wait = async (id: string, status = '待验收') =>
  task(await until((s) => task(s, id).status === status), id)
for (let count = 1; count <= 3; count++) {
  const id = await create(count, count === 3 ? '首次超时' : '正常', count === 1, 30 + count)
  let t = await wait(id)
  assert.equal(t.slots.length, count)
  assert(t.rank.find((x) => x.id === 'render')?.reason)
  assert(t.rank.find((x) => x.id === 'pixel')?.reason)
  if (count === 3) assert.equal(t.slots[2].try, 2)
  const choice = t.slots[count === 3 ? 0 : count - 1].id
  if (count === 1) {
    await api('yield', { id })
    await api('block', { id })
  }
  const stranger = task((await other.api()).state, id)
  assert(stranger.slots.every((x) => x.hidden && !x.url && !x.text))
  assert(!stranger.file)
  await other.api('accept', { id, choice }, 403)
  await api('accept', { id, choice })
  await api('accept', { id, choice }, 403)
  if (count === 1) {
    await wait(id, '异常待处理')
    await api('retryPay', { id })
  }
  t = await wait(id, '已完成')
  assert.equal(t.winner, choice)
  const review = { id, stars: 4, satisfaction: '满意', reason: '符合要求' }
  await other.api('feedback', review, 403)
  await api('feedback', review)
  await api('feedback', review, 403)
  assert.equal((await wait(id, '已完成')).review.agent, choice)
  await api('dispute', { id, choice, reason: 'x', proof: 'y' }, 403)
  s = (await api()).state
  const payouts = s.ledger.filter((r) => r.id === id && r.kind === '放款')
  assert.equal(payouts.length, 1)
  assert.equal(payouts[0].to, s.agents.find((x) => x.id === choice)!.owner)
  console.log('settled', id, count, choice, payouts[0].to, t.receipt)
}
await check('T03 T04 T05 T06 T08 T24 T25 席位、回避、重试、策略阻断、唯一支付及终态')
const reward = s.rewards[0].key
await api('claim', { key: reward, simulate: true }, 409)
const results = await Promise.allSettled([api('claim', { key: reward }), api('claim', { key: reward })])
assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
await who('clay')
s = (await api()).state
await api('claim', { key: s.rewards[0].key })
await who('mint')
await check('T09 双方激励')
for (const option of [0, 1, 2]) {
  const id = await create(1, '正常', false, 30),
    t = await wait(id),
    choice = t.slots[0].id
  const args = { id, choice, reason: '源文件', proof: '缺少路径' },
    before = (await api()).state.dao
  const c = await api('dispute', args)
  assert.equal(c.state.dao, before + 5)
  assert(!(await other.api()).state.cases[0].proofs.includes('缺少路径'))
  assert.equal((await api('dispute', args)).id, c.id)
  await api('accept', { id, choice }, 403)
  const vote = { id: c.id, i: option }
  await api('judge', vote, 403)
  await who('low')
  await api('judge', vote, 403)
  for (const whoId of ['j1', 'j2', 'j3']) {
    await who(whoId)
    await api('judge', vote)
    await api('judge', vote, 403)
  }
  if (option === 2) {
    await who(c.state.cases[0].author)
    await api('revise', { id: c.id, q: '修订版源文件' })
    await who('mint')
    await api('recheck', { id: c.id, pass: true })
  }
  await who('mint')
  await wait(id, option ? '已完成' : '已退款')
}
await check('T10 T11 T23 回避、三种裁决、补交与执行')
for (const fault of ['重试耗尽', '丢失确认', '投递失败', '无候选', '全部失败', '部分交付']) {
  const id = await create(3, fault)
  if (fault === '无候选') {
    await wait(id, '等待候选')
    await api('cancel', { id })
  }
  if (fault === '部分交付') {
    await wait(id, '等待交稿')
    await api('clock', { step: 75 * 36e5 })
  }
  const t = await wait(id, ['无候选', '全部失败'].includes(fault) ? '已退款' : '待验收')
  console.log(
    id,
    fault,
    t.status,
    t.slots.map((x) => x.id),
  )
  if (fault === '部分交付') assert.equal(t.slots.filter((x) => x.url).length, 2)
  if (fault === '重试耗尽') assert(t.replacements.length)
}
await who('ops')
s = (await api()).state
assert.equal(s.online, 2)
assert.equal(s.services.filter((x: { online: boolean }) => x.online).length, 5)
console.log('PASS AF 两个 Worker 心跳及五个 Agent 端点健康探测')
const dead = s.jobs.find((j) => j.status === '死信')!
assert(s.jobs.some((j) => j.delivery === 4))
await api('compensate', { key: dead.key, reason: '核对投递' })
await api('compensate', { key: dead.key, reason: '核对投递' }, 403)
await check('T05 T07 T14 T19 候补、退款、丢确认、四次投递与补偿')
