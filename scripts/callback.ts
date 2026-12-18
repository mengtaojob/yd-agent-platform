import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import type { NextApiRequest, NextApiResponse } from 'next'
import { signed } from '../packages/agent-sdk/gateway'
import type { Row } from '../packages/domain/model'
Object.assign(process.env, {
  YD_SECRET: randomUUID(),
  YD_MODE: 'SIM',
  YD_DB: 'callback-' + randomUUID(),
})
const { read, save, tx } = await import('../packages/storage/db')
const { default: callback } = await import('../pages/api/callback')
const scene = '故障演练',
  traceId = randomUUID(),
  taskId = 'YD-test'
const current = () => tx(() => read(scene))
tx(() => {
  const s = read(scene)
  s.jobs.push({
    type: '执行',
    id: taskId,
    i: 0,
    agent: 'poly',
    try: 2,
    status: '执行中',
    trace: traceId,
    key: randomUUID(),
    due: Date.now(),
    lease: Date.now() + 2500,
  })
  save(s)
})
function deliver(patch: Row = {}, valid = true) {
  const body = {
    time: Date.now(),
    traceId,
    result: { traceId, agentId: 'poly', attempt: 2, taskId, slotId: 0, status: 'completed', ...patch },
  }
  let status = 200
  const req = {
    body,
    headers: { 'x-yd': valid ? signed(body) : 'invalid' },
  } as unknown as NextApiRequest
  const res = {
    json() {},
    status(n: number) {
      status = n
      return { end() {} }
    },
  } as unknown as NextApiResponse
  callback(req, res)
  return status
}
assert.equal(deliver({}, false), 403)
for (const value of [
  { attempt: 1 },
  { taskId: 'other' },
  { slotId: 1 },
  { agentId: 'imi' },
  { traceId: 'other' },
]) {
  assert.equal(deliver(value), 200)
  assert(!current().jobs[0].callback)
}
assert.equal(deliver(), 200)
assert.equal(deliver({ status: 'failed' }), 200)
assert.equal(current().jobs[0].callback, 'completed')
tx(() => {
  const s = read(scene)
  s.jobs[0].status = '成功'
  save(s)
})
deliver({ status: 'failed' })
const s = current()
assert.equal(s.jobs[0].status, '成功')
assert.equal(s.jobs[0].callback, 'completed')
assert.equal(s.audit.filter((e) => e.text.startsWith('签名回调')).length, 1)
assert.equal(s.audit.filter((e) => e.text.startsWith('迟到或重复回调')).length, 7)
assert.equal(s.ledger.length, 0)
console.log('PASS T05 T20 回调签名、过期尝试、任务、席位、身份、追踪号、重复及终态保护')
