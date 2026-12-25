// 本机 EVM 合约回归，验证资金守恒、裁决结算与事务中断后的回执恢复。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { advanceDisputes, client, sync, reconcile, write, deployment, hash, logs, guard } from './chain.mjs'
import { read, save, tx, blocked } from '../packages/storage/db.ts'
import { economy } from '../packages/domain/economy.ts'
import { command } from '../packages/domain/actions.ts'
import { base, taskForm, U } from '../packages/domain/model.ts'
assert.equal(process.env.YD_MODE, 'EVM')
await guard()
const scene = '本机链'

const { nexus, accounts, yd, vault } = deployment()
/** 以 user 在测试场景执行 op，d 为领域载荷，crash 指定同步时是否模拟中断。 */
async function apply(op, d, user = 'mint', crash = false) {
  const x = tx(() => {
    const s = read(scene)
    const result = command(s, user, op, d)
    save(s)
    return result
  })
  if (crash) {
    await assert.rejects(sync(true), /模拟确认后中断/)
    assert(blocked(scene))
    console.log('确认后中断，恢复待处理意图')
  }
  await sync()
  return x
}
// strategy 控制测试任务是否将本金存入收益金库。
const start = async (strategy) => {
  const { id } = await apply('save', {
    ...taskForm(base),
    title: '合约验证 ' + randomUUID().slice(0, 6),
    amount: 10 * U,
    seats: 1,
    tags: ['image', 'fun'],
    auto: false,
    deadline: base + 80 * 36e5,
    strategy,
  })
  await apply('authorize', { id })
  await apply('lock', { id })
  tx(() => {
    const s = read(scene),
      t = s.tasks.find((t) => t.id === id)
    t.slots = [{ id: 'dali', status: '已交稿', url: '/artifacts/dali.png', try: 1 }]
    t.status = '待验收'
    t.reviewUntil = base + 48 * 36e5
    save(s)
  })
  return id
}
/** 结算任务 id。refund 控制退款，crash 控制同步中断演练。 */
async function settle(id, refund = false, crash = false) {
  tx(() => {
    const s = read(scene),
      j = s.jobs.find((j) => j.type === '结算' && j.id === id && j.status === '等待')
    assert(j)
    j.status = '成功'
    economy(s, 'mint', '_pay', { id, internal: true, refund })
    save(s)
  })
  if (crash) {
    await assert.rejects(sync(true), /模拟确认后中断/)
    assert(blocked(scene))
    console.log('确认后中断，恢复放款')
  }
  await sync()
  assert.equal(
    (await logs()).filter((l) => l.args.id === hash(id) && [7, 8].includes(l.args.kind)).length,
    1,
  )
}
// 为每次直接合约测试生成独立操作键。
const key = () => hash(randomUUID())
let id = await start(true)
await assert.rejects(write(accounts.ops, vault, 'redeem', [hash(id)]))
await assert.rejects(write(accounts.ops, nexus, 'settle', [key(), hash(id), accounts.ops, false]))
await assert.rejects(write(accounts.mint, nexus, 'settle', [key(), hash(id), accounts.ops, false]))
await apply('yield', { id })
await apply('accept', { id, choice: 'dali' })
await settle(id, false, true)
await assert.rejects(write(accounts.mint, nexus, 'settle', [key(), hash(id), accounts.mint, true]))
await apply('claim', { key: '任务 ' + id })
await reconcile()
id = await start(true)
const dispute = await apply('dispute', { id, choice: 'dali', reason: '资料不完整', proof: '只有位图' })
await assert.rejects(write(accounts.mint, nexus, 'settle', [key(), hash(id), accounts.neo, false]))
await assert.rejects(write(accounts.neo, nexus, 'vote', [key(), hash(id), 1]))
await write(accounts.j1, yd, 'transfer', [accounts.low, 55])
await apply('judge', { id: dispute.id, i: 0 }, 'j1')
await assert.rejects(write(accounts.j1, nexus, 'vote', [key(), hash(id), 1]))
await assert.rejects(write(accounts.low, nexus, 'vote', [key(), hash(id), 0]))
await write(accounts.low, yd, 'transfer', [accounts.j1, 55])
for (const who of ['j2', 'j3']) await apply('judge', { id: dispute.id, i: 0 }, who)
// 此时链仍处于 Return，不能先发出要求 Closed 的奖励指令。
await assert.rejects(apply('claim', { key: '仲裁 ' + dispute.id + ' j1' }, 'j1'))
assert(!blocked(scene))
await settle(id, true)
assert.equal(tx(() => read(scene)).cases[0].transactions.length, 5)
console.log('PASS 裁决与执行间隙禁止领取，不生成无法确认的奖励意图')
await apply('claim', { key: '仲裁 ' + dispute.id + ' j1' }, 'j1')
await reconcile()
console.log(
  'PASS 锁定、金库、收益、赎回、单次放款、退款、当事人回避、快照转币、重复投票、仲裁奖励、越权拦截',
)
const promoted = tx(() => read(scene)).agents.find((a) => a.id === 'dali')
const before = (await logs()).length
await apply('promoteAgent', { id: promoted.id }, promoted.owner, true)
await assert.rejects(apply('promoteAgent', { id: promoted.id }, promoted.owner), /尚未到期/)
await apply('sendYD', { to: 'low', amount: 4 }, 'mint', true)
await reconcile()
assert.deepEqual((await logs()).slice(before).map((log) => log.args.kind), [11, 12])
console.log('PASS 推广费链上回流与 YD 转账，确认后恢复各只有一笔')

/** 将测试链时间推进 hours 小时并挖块。 */
async function advanceHours(hours) {
  await client.request({ method: 'evm_increaseTime', params: [hours * 3600] })
  await client.request({ method: 'evm_mine', params: [] })
  await sync()
  await advanceDisputes()
  await sync()
}
for (const refund of [false, true]) {
  const job = await start(true)
  const { id: caseId } = await apply('dispute', { id: job, choice: 'dali', reason: '超时复审', proof: '测试材料' })
  await assert.rejects(write(accounts.mint, nexus, 'settle', [key(), hash(job), accounts.mint, true]))
  if (refund) {
    // 投票已在应用排队，但索引器停到链上截止以后才恢复。
    tx(() => {
      const s = read(scene)
      command(s, 'j1', 'judge', { id: caseId, i: 1 })
      save(s)
    })
    assert(blocked(scene))
  }
  await advanceHours(49)
  const review = tx(() => read(scene)).cases.find((c) => c.id === caseId)
  assert.equal(review.round, 2)
  assert.deepEqual(review.history.at(-1), {})
  await assert.rejects(write(accounts.j1, nexus, 'vote', [key(), hash(job), 2]))
  if (refund) {
    await advanceHours(49)
    assert.equal(tx(() => read(scene)).cases.find((c) => c.id === caseId).status, '超时退款')
    await advanceDisputes()
    assert(!blocked(scene))
  } else {
    for (const who of ['j1', 'j2', 'j3']) await apply('judge', { id: caseId, i: 1 }, who)
  }
  await settle(job, refund, true)
  const state = tx(() => read(scene))
  assert.equal(state.ledger.filter((row) => row.id === job && row.kind === '争议费').length, 1)
  assert.equal(state.ledger.filter((row) => row.id === job && row.kind === (refund ? '退款' : '放款')).length, 1)
}
await reconcile()
console.log('PASS 链上首轮超时进入复审，三票放款或最终超时退款，各只结算一次')
