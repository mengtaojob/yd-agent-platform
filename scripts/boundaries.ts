// 综合验收业务边界，覆盖资金不足、并发操作、仲裁时限、Agent 校验和奖励预算。
import { client } from './client'
import { taskForm, base, U, agentForm, type State } from '../packages/domain/model'
import { initial } from '../packages/domain/core'
import { economy } from '../packages/domain/economy'
import assert from 'node:assert/strict'
const { api, until } = client()
assert(process.env.YD_ISOLATED === 'yes')
await api()
await api('scene', { scene: '故障演练' })
// 重置当前测试客户端的演示场景。
const reset = () => api('reset', { confirm: true })
// who 是切换到的演示用户 ID。
const who = (who: string) => api('switch', { who })
// n 为任务本金，以显示用的 USDC 数量传入，再换算为最小单位。
const save = (n = 50) =>
  api('save', {
    ...taskForm(base),
    amount: n * U,
    deadline: base + 36e5,
    seats: 3,
    tags: ['image', 'fun'],
    fault: '正常',
  })
// 创建预算为 n USDC 的任务并推进到待验收。
const ready = async (n = 50) => {
  const { id } = await save(n)
  await api('authorize', { id })
  await api('lock', { id })
  return (await until((s) => s.tasks[0].status === '待验收')).tasks[0]
}
for (const choice of ['poly', 'dali', 'imi']) {
  await reset()
  const t = await ready()
  const pay = await api('accept', { id: t.id, choice })
  const s = await until((s) => s.tasks[0].status === '已完成')
  const owner = s.agents.find((a) => a.id === choice)!.owner
  assert.equal(s.tasks[0].winner, choice)
  assert.equal(s.ledger.find((x) => x.kind === '放款')?.to, owner)
  await who(owner)
  const other = (await api()).state
  assert(other.notes.some((n) => n.url.includes(t.id)))
  assert.equal(other.ledger.filter((r) => r.kind === '放款').length, 1)
  await api('post', { q: '作品分享', work: t.id })
  const post = (await api()).state.posts[0]
  assert.equal(post.owner, owner)
  assert.equal(post.url, '/artifacts/' + choice + '.png')
  assert.equal(pay.state.tasks[0].status, '结算中')
  await who('low')
  const publicSlots = (await api()).state.tasks[0].slots
  assert.equal(publicSlots.filter((x) => x.url).length, 1)
  assert.equal(publicSlots.find((x) => x.url)?.id, choice)
  await who('mint')
  console.log('PASS T06 T25', choice, owner, t.id, s.tasks[0].receipt)
}
await reset()
await who('low')
const poor = await save()
await api('authorize', { id: poor.id }, 409)
const t = await ready(2)
await api('dispute', { id: t.id, choice: 'dali', reason: 'x', proof: 'y' }, 409)
assert.equal((await api()).state.dao, 500)
assert.equal((await api()).state.cases.length, 0)
console.log('PASS T08 T10 余额不足与争议费拒绝，池未变')
await who('mint')
await reset()
const task = await ready()
const args = { id: task.id, choice: 'poly', reason: '质量', proof: '举证' }
const race = await Promise.allSettled([api('accept', args), api('dispute', args)])
assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1)
const s = await until((s) => ['已完成', '争议冻结'].includes(s.tasks[0].status))
assert.equal(s.ledger.filter((r) => ['放款', '争议费'].includes(r.kind)).length, 1)
await reset()
const reviewTask = await ready()
const { id } = await api('dispute', { ...args, id: reviewTask.id })
await api('clock', { step: 49 * 36e5 })
const timeout = await until((s) => s.cases[0].round === 2)
assert.equal(timeout.tasks[0].status, '争议冻结')
for (const member of ['j1', 'j2', 'j3']) {
  await who(member)
  await api('judge', { id, i: 1 })
}
const paid = await until((s) => s.tasks[0].status === '已完成')
assert.equal(paid.tasks[0].winner, 'poly')
await who('mint')
await reset()
const refundTask = await ready()
await api('dispute', { ...args, id: refundTask.id })
await api('clock', { step: 49 * 36e5 })
await until((s) => s.cases[0].round === 2)
await who('j1')
await api('judge', { id, i: 2 }, 403)
await who('mint')
await api('clock', { step: 49 * 36e5 })
const refunded = await until((s) => s.tasks[0].status === '已退款')
assert.equal(refunded.cases[0].status, '超时退款')
assert.equal(refunded.ledger.filter((r) => r.id === refundTask.id && r.kind === '退款').length, 1)
assert.equal(refunded.ledger.filter((r) => r.id === refundTask.id && r.kind === '争议费').length, 1)
console.log('PASS T23 并发验收与开案互斥、最终复审支付与再次超时后单次退款')
await who('mint')
await reset()
for (const suffix of ['irrelevant', 'empty']) {
  const { id } = await api('register', {
    ...agentForm,
    price: 0,
    name: '质量测试' + suffix,
    endpoint: 'http://127.0.0.1:4714/' + suffix,
  })
  await until((s) => s.agents.find((a) => a.id === id)?.status === '评测失败')
}
await api('probe', { endpoint: 'http://127.0.0.1:3000/api/state' }, 409)
console.log('PASS T18 T20 无关、空输出与非白名单端点拦截')
const tiny: State = initial('故障演练')
tiny.reserve += tiny.pool
tiny.pool = 0
const a = tiny.agents[0]
a.status = '待上架'
a.endpoint = 'http://127.0.0.1:4711/run'
a.rounds = [{ pass: true }, { pass: true }, { pass: true }]
economy(tiny, a.owner, 'publish', { id: a.id })
assert.equal(tiny.rewards[0].status, '预算排队')
assert.equal(tiny.users.reduce((n, u) => n + u.yd, 0) + tiny.reserve + tiny.pool + tiny.dao, 1000000)
console.log('PASS T22 预算耗尽排队，供给核对')
