// 验证 Worker 在截止时回收席位、拒绝晚稿并按有效交付决定去向。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { command } from '../packages/domain/actions'
import { taskForm, U } from '../packages/domain/model'
import { dispatch } from '../packages/domain/fair'
import { initial } from '../packages/domain/core'
Object.assign(process.env, { YD_DB: 'deadline-' + randomUUID(), YD_MODE: 'SIM' })
const { finish, claim, perform, tick } = await import('../apps/worker/engine')
const { tx, save, read } = await import('../packages/storage/db')
for (const valid of [0, 1]) {
  const scene = '截止' + valid
  const s = initial(scene)
  const { id } = command(s, 'mint', 'save', {
    ...taskForm(s.now),
    seats: 3,
    auto: false,
    amount: 50 * U,
    tags: ['image', 'fun'],
    deadline: s.now + 500,
  })
  command(s, 'mint', 'authorize', { id })
  command(s, 'mint', 'lock', { id })
  const t = s.tasks[0]
  dispatch(s, t)
  const out = { output: { url: '/artifacts/poly.png' } }
  if (valid) finish(s, s.jobs[0], out)
  s.now = t.deadline
  finish(s, s.jobs[1], out)
  assert.equal(t.slots.filter((x) => x.url).length, valid, '截止后不得接受交稿')
  assert.equal(t.status, valid ? '待验收' : '结算中')
  assert(s.agents.slice(0, 3).every((a) => a.busy === 0))
  tx(() => save(s))
  tick('test')
  const job = claim('test')
  if (!valid) {
    assert.equal(job?.j.type, '结算')
    await perform(job!)
  } else assert(!job)
  tick('test')
  const after = tx(() => read(scene))
  assert.equal(after.tasks[0].status, valid ? '待验收' : '已退款')
  assert.equal(after.ledger.filter((x) => x.kind === '退款').length, 1 - valid)
  assert(!after.jobs.some((j) => ['等待', '待重试', '执行中'].includes(j.status)))
}
console.log('PASS T05 T07 截止与完成同刻，拒收晚稿、关闭待投递与在途席位，释放容量并按有效份数处理')
{
  const s = initial('故障演练')
  const { id } = command(s, 'mint', 'save', {
    ...taskForm(s.now),
    auto: false,
    seats: 1,
    fault: '无候选',
    tags: ['image', 'fun'],
    amount: 50 * U,
    deadline: s.now + 500,
  })
  command(s, 'mint', 'authorize', { id })
  command(s, 'mint', 'lock', { id })
  const t = s.tasks[0]
  assert.equal(dispatch(s, t), 0)
  assert.equal(t.status, '等待候选')
  assert.throws(() => command(s, 'low', 'match', { id, restore: true }))
  command(s, 'mint', 'match', { id, restore: true })
  assert.throws(() => command(s, 'mint', 'match', { id, restore: true }))
  assert.equal(dispatch(s, t), 1)
  assert(t.previousRanks[0].rows.some((x: { reason: string }) => x.reason === '演练服务离线'))
  assert.equal(s.ledger.filter((r) => r.id === id && r.kind === '托管').length, 1)
  console.log('PASS T07 恢复演练服务后按原需求重配，保留前次快照且未重复锁款')
}
