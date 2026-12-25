// 验证 Agent 评测复核、重新上架后的价格和运营权限。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initial, snapshot } from '../packages/domain/core'
import { command } from '../packages/domain/actions'
import { agentForm } from '../packages/domain/model'
Object.assign(process.env, { YD_DB: 'review-' + randomUUID(), YD_MODE: 'SIM' })
const { finish } = await import('../apps/worker/engine')
const s = initial('从发布开始')
const body = {
  ...agentForm,
  price: 0,
  manual: true,
  publish: true,
  endpoint: 'http://127.0.0.1:4714/run',
}
for (const bad of ['[]', 'null', '"a"', '0', '{}'])
  assert.throws(() => command(s, 'clay', 'register', { ...body, input: bad }))
const { id } = command(s, 'clay', 'register', body)
for (const v of [1, 2]) {
  if (v === 2) command(s, 'clay', 'register', { ...body, id })
  for (let i = 1; i <= 3; i++) finish(s, s.jobs.at(-1)!, { output: { text: '评测样例' } })
  assert.equal(snapshot(s, 'ops').pendingReviews[0].v, v)
  assert.equal(snapshot(s, 'mint').pendingReviews.length, 0)
  assert.throws(() => command(s, 'clay', 'off', { id }))
  assert.throws(() => command(s, 'clay', 'publish', { id }))
  const d = { id, v, reason: '核对交付样例', pass: v === 2 }
  assert.throws(() => command(s, 'clay', 'moderate', d))
  assert.throws(() => command(s, 'ops', 'moderate', { ...d, v: v - 1 }))
  command(s, 'ops', 'moderate', d)
  assert.equal(s.agents.at(-1)?.status, v === 1 ? '评测失败' : '已上架')
  assert.throws(() => command(s, 'ops', 'moderate', d))
}
assert.equal(s.rewards.length, 1)
assert.equal(s.audit.length, 2)
console.log('PASS T01 复核退回、改版、旧版拦截、自动上架与奖励一次')
command(s, 'mint', 'hire', { id, price: 0 })
/** 将当前 Agent 改为 USDC 最小单位价格 price，并完成三轮新版评测。 */
function relist(price: number) {
  command(s, 'clay', 'register', { ...body, id, manual: false, price })
  for (let i = 1; i <= 3; i++) finish(s, s.jobs.at(-1)!, { output: { text: '新版样例' } })
  assert.equal(s.agents.at(-1)?.status, '已上架')
}
relist(5000000)
const h = s.hires[0]
assert(!h.free)
h.free = true // 旧版本缓存不能绕过现价
assert.throws(() => command(s, 'mint', 'use', { id, q: '测试' }))
command(s, 'mint', 'hire', { id, price: 5000000 })
relist(0)
command(s, 'mint', 'use', { id, q: '免费时保留已购额度' })
finish(s, s.jobs.at(-1)!, { output: { text: '成功' } })
assert.equal(h.count, 1)
relist(5000000)
command(s, 'mint', 'use', { id, q: '消耗一次' })
finish(s, s.jobs.at(-1)!, { output: { text: '成功' } })
assert.equal(h.count, 0)
assert.equal(s.ledger.filter((x) => x.kind === '雇佣').length, 1)
console.log('PASS T02 改价按新版本判断免费资格，保留已购额度并只扣一次')
const limit = { id, v: s.agents.at(-1)!.v, reason: '服务维护', restrict: true }
assert.throws(() => command(s, 'mint', 'restrict', limit))
assert.throws(() => command(s, 'ops', 'restrict', { ...limit, v: 1 }))
command(s, 'ops', 'restrict', limit)
assert.equal(snapshot(s, 'mint').serviceControls.length, 0)
assert.equal(snapshot(s, 'ops').serviceControls.find((x: { id: string }) => x.id === id).status, '受限')
assert.throws(() => command(s, 'clay', 'publish', { id }))
assert.throws(() => command(s, 'clay', 'register', { ...body, id }))
assert.throws(() => command(s, 'mint', 'hire', { id, price: 5000000 }))
command(s, 'ops', 'restrict', { ...limit, restrict: false })
assert.equal(s.agents.at(-1)?.status, '已暂停')
command(s, 'clay', 'publish', { id })
assert.equal(s.agents.at(-1)?.status, '已上架')
assert.equal(s.rewards.length, 1)
console.log('PASS T01 T14 运营限制、作者不可绕过、解除后再上架且无重复奖励')
