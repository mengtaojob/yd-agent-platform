import assert from 'node:assert/strict'
import { encodeAbiParameters, encodeEventTopics, getAbiItem } from 'viem'
import { sepolia } from 'viem/chains'
import { escrowReceipt } from '../packages/chain/platform-escrow.ts'
import { platformTaskLabel, taskEscrowAbi } from '../packages/chain/task-escrow.ts'

const escrow = '0x0000000000000000000000000000000000000001'
const token = '0x0000000000000000000000000000000000000002'
const relayer = '0x0000000000000000000000000000000000000003'
const owner = '0x0000000000000000000000000000000000000004'
const author = '0x0000000000000000000000000000000000000005'
const block = { number: 42n, timestamp: 1600000000n, hash: '0x' + '42'.repeat(32) }
const hash = '0x' + '01'.repeat(32)
const draft = { id: 'local-task', escrow, token, owner, author, minutes: 10, preparedId: '8', postHash: null }
const deadline = block.timestamp + 600n
const event = (eventName, indexed, data) => ({
  address: escrow,
  topics: encodeEventTopics({ abi: taskEscrowAbi, eventName, args: indexed }),
  data: encodeAbiParameters(getAbiItem({ abi: taskEscrowAbi, name: eventName }).inputs.filter((input) => !input.indexed), data),
})
const posted = event('Posted', { owner, id: 8n, author }, [token, 1n, deadline, platformTaskLabel(draft.id)])
const receipt = { status: 'success', from: owner, to: relayer, blockNumber: block.number, blockHash: block.hash, logs: [posted] }
const rpc = {
  getChainId: async () => sepolia.id,
  getBlock: async () => block,
  getBlockNumber: async () => block.number + 1n,
  getTransactionReceipt: async () => receipt,
}
const verify = (task = draft) => escrowReceipt({ escrow, token, rpc, rehearsal: false }, task, hash)
assert.deepEqual(await verify(), { orderId: '8', deadline: Number(deadline) })
assert.equal(await verify({ ...draft, id: 'other-task' }), undefined)
receipt.logs = [{ ...posted, address: relayer }]
assert.equal(await verify(), undefined)
receipt.logs = [posted]
receipt.status = 'reverted'
assert.equal(await verify(), undefined)
receipt.status = 'success'

const postedTask = { ...draft, orderId: '8', postHash: hash }
receipt.logs = [event('Settled', { owner, id: 8n, recipient: author }, [token, 1n, 2])]
assert.deepEqual(await verify(postedTask), { result: 'paid' })
receipt.logs = [event('Settled', { owner, id: 8n, recipient: owner }, [token, 1n, 3])]
assert.deepEqual(await verify(postedTask), { result: 'refunded' })
console.log('PASS 钱包中转回执可同步发单和结算，拒绝失败交易、其他任务和非托管合约事件')
