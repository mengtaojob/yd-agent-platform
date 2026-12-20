import assert from 'node:assert/strict'
import { initial } from '../packages/domain/core'
import { command } from '../packages/domain/actions'
import { agentForm, taskForm, base, U } from '../packages/domain/model'
import { rank } from '../packages/domain/fair'
import { economy, escalateCase } from '../packages/domain/economy'
const s = initial('从发布开始')
// 本测试隔离奖励规则，三轮服务实际调用另见 integration.ts。
function publish(name: string, id?: string) {
  const { id: key } = command(s, 'clay', 'register', {
    ...agentForm,
    id,
    name,
    endpoint: 'http://127.0.0.1:4714/run',
    price: 0,
  })
  const a = s.agents.find((x) => x.id === key)!
  a.status = '待上架'
  a.rounds = [1, 2, 3].map((no) => ({ pass: true, no }))
  command(s, 'clay', 'publish', { id: key })
  return key
}
const a = publish('ClayBloom')
assert.equal(s.rewards[0].status, '待领取')
assert.throws(() => command(s, 'clay', 'hire', { id: a, price: 0 }))
publish('ClayBloom 修订', a)
assert.equal(s.rewards.length, 1)
publish('克隆服务')
assert.equal(s.rewards[1].status, '重复')
command(s, 'clay', 'claim', { key: s.rewards[0].key })
assert.equal(s.pool, 99980)
for (let i = 1; i <= 7; i++) {
  const { id } = command(s, 'clay', 'save', {
    ...taskForm(base),
    title: '测试任务' + (i === 7 ? 5 : i),
    amount: U,
    auto: false,
    tags: ['image', 'fun'],
    deadline: base + 36e5,
  })
  command(s, 'clay', 'authorize', { id })
  command(s, 'clay', 'lock', { id })
  const t = s.tasks[0]
  assert.equal(rank(s, t).find((x) => x.id === a)?.reason, '本人回避')
  if (i === 1) {
    command(s, 'clay', 'cancel', { id })
    economy(s, 'clay', '_pay', { id, refund: true, internal: true })
    assert.equal(s.rewards.at(-1)?.status, '取消')
  } else assert.equal(s.rewards.at(-1)?.status, i === 7 ? '重复' : '预留')
}
const { id } = command(s, 'clay', 'save', {
  ...taskForm(base),
  title: '超限任务',
  amount: U,
  auto: false,
  tags: ['image'],
  deadline: base + 36e5,
})
command(s, 'clay', 'authorize', { id })
command(s, 'clay', 'lock', { id })
assert.equal(s.rewards.at(-1)?.status, '超限')
assert.equal(s.rewards.filter((r) => r.status === '预留').length, 5)
assert.equal(s.users.reduce((n, u) => n + u.yd, 0) + s.pool + s.dao + s.reserve, 1000000)
console.log(
  'PASS T22 未获胜上架可领取、版本及克隆去重、自雇与本人派单回避、退款释放、重复任务、每日上限与总量',
)

const agent = s.agents.find((agent) => agent.id === a)!
const author = s.users.find((user) => user.id === 'clay')!
const low = s.users.find((user) => user.id === 'low')!
const poolBefore = s.pool
assert.throws(() => command(s, 'mint', 'promoteAgent', { id: a }), /自己的|自己已上架/)
assert.throws(() => command(s, 'low', 'sendYD', { to: 'clay', amount: 4 }), /余额不足/)
assert.throws(() => command(s, 'clay', 'sendYD', { to: 'low', amount: 1.5 }), /非法转账/)
const authorBefore = author.yd
const lowBefore = low.yd
command(s, 'clay', 'promoteAgent', { id: a })
assert.equal(agent.promotedUntil, s.now + 24 * 36e5)
assert.throws(() => command(s, 'clay', 'promoteAgent', { id: a }), /尚未到期/)
command(s, 'clay', 'sendYD', { to: 'low', amount: 4 })
assert.equal(author.yd, authorBefore - 14)
assert.equal(low.yd, lowBefore + 4)
assert.equal(s.pool, poolBefore + 10)
assert.equal(s.users.reduce((n, u) => n + u.yd, 0) + s.pool + s.dao + s.reserve, 1000000)
console.log('PASS 推广扣费、回流、有效期、授权校验、整数转账及总量守恒')

const dispute = { id: 'DIS-TEST', status: '投票中', owner: 'mint', author: 'clay', jury: [] }
s.cases.push(dispute)
const balances = s.users.map((u) => [u.yd, u.usdc])
escalateCase(s, dispute, '投票截止未达到三票')
assert.throws(() => command(s, 'mint', 'ackEscalation', { id: dispute.id }), /仅运营/)
command(s, 'ops', 'ackEscalation', { id: dispute.id })
const notifications = s.notes.length
command(s, 'ops', 'ackEscalation', { id: dispute.id })
assert.equal(s.notes.length, notifications)
assert.equal(dispute.status, '升级处理')
assert.deepEqual(s.users.map((u) => [u.yd, u.usdc]), balances)
console.log('PASS 仲裁升级登记、运营接手权限、通知去重及余额不变')
