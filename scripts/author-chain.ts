// 验证本地 EVM 模式的上架奖励、钱包断开及按次雇佣真实账本记录。
import assert from 'node:assert/strict'
import { client } from './client'
import { agentForm, U } from '../packages/domain/model'
const { api, until } = client()
const initial = (await api()).state
assert(initial.mode === 'EVM' && process.env.YD_ISOLATED === 'yes', '只在专用本机测试链运行')
await api('switch', { who: 'clay' })
const { id } = await api('register', { ...agentForm, name: 'ClayBloom' + Date.now(), price: 5 * U })
await until((s) => s.agents.find((a) => a.id === id)?.status === '评测失败')
await api('repair', { id })
await until((s) => s.agents.find((a) => a.id === id)?.status === '待上架')
const state = (await api('publish', { id })).state
const reward = state.rewards.find((r) => r.key === '上架 ' + id)
assert(reward?.amount === 20 && reward.status === '待领取')
const claimed = (await api('claim', { key: reward.key })).state
assert.equal(claimed.pool, initial.pool - 20)
assert.match(claimed.ledger[0].tx, /^0x[a-f0-9]{64}$/)
await api('switch', { who: 'mint' })
await api('connect', {})
await api('hire', { id, price: 5 * U }, 409)
await api('connect', {})
const key = crypto.randomUUID()
await api('hire', { id, price: 5 * U }, 200, key)
const result = (await api('hire', { id, price: 5 * U }, 200, key)).state
assert.equal(result.ledger.filter((r) => r.id === id).length, 1)
assert.equal(result.hires.find((h) => h.id === id)?.count, 1)
assert.match(result.ledger[0].tx, /^0x[a-f0-9]{64}$/)
console.log('PASS EVM 独立上架奖励 20 YD', claimed.ledger[0].tx)
console.log('PASS EVM 断开拒付、连接恢复、按次雇佣 5 USDC、同键再提交一次扣款', result.ledger[0].tx)
