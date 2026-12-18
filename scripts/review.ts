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
