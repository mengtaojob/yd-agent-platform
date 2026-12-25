// 验证 Sepolia TaskEscrow 合约的发单、验收、到期退款和错误路径。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import solc from 'solc'
import { createTestClient, http, publicActions, walletActions, erc20Abi, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'
import { compile } from './compile-contracts.mjs'

const cfg = sepoliaConfig()
assert(cfg.rehearsal && process.env.YD_ISOLATED === 'yes', '只允许在独立演练环境运行')
const client = createTestClient({
  mode: 'anvil', chain: sepolia, transport: http(cfg.rpcUrl), cacheTime: 0,
}).extend(publicActions).extend(walletActions)
assert.equal(await client.getChainId(), sepolia.id)
assert.match(await client.request({ method: 'web3_clientVersion' }), /anvil/i)
const { taskEscrow: address, yd, usd, deployer, rehearsal, nexus } = JSON.parse(readFileSync(cfg.deploymentFile))
const owner = privateKeyToAccount(process.env.YD_SEPOLIA_PRIVATE_KEY)
assert(rehearsal && address && deployer === owner.address)
const [author, other] = (await client.getAddresses()).filter(a => a !== deployer)
const abi = compile(solc, 'TaskEscrow.sol').TaskEscrow.abi
// functionName 为写方法，args 为 ABI 参数，account 默认为发单账户。
const call = (functionName, args, account = owner) => ({ address, abi, account, functionName, args })
// functionName 与 args 传给只读合约调用。
const read = (functionName, ...args) => client.readContract({ address, abi, functionName, args })
/** 执行交易描述 request 并检查回执成功。 */
async function send(request) {
  const hash = await client.writeContract(request)
  const receipt = await client.waitForTransactionReceipt({ hash })
  assert.equal(receipt.status, 'success')
}
// request 为预期回滚的调用，reason 匹配预期错误。
const reject = (request, reason) => assert.rejects(client.simulateContract(request), reason)
for (const [token, amount, label] of [[yd, 7n, 'YD'], [usd, 1250000n, 'MockUSDC']]) {
  const balance = who => client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] })
  // 按部署人、作者、托管合约、Nexus 的顺序采集对账余额。
  const balances = () => Promise.all([deployer, author, address, nexus].map(balance))
  const [payer, recipient, locked, pool] = await balances()
  const id = await read('count', deployer) + 1n
  const post = n => call('post', [n, author, token, amount, 120n, '测试订单'])
  await send({ account: owner, address: token, abi: erc20Abi, functionName: 'approve', args: [address, amount * 2n] })
  await reject(call('post', [id, author, zeroAddress, amount, 120n, '无效资产']), /asset/)
  await send(post(id))
  await reject(post(id), /stale id/)
  assert.deepEqual(await balances(), [payer - amount, recipient, locked + amount, pool])
  await reject(call('accept', [id], other), /not payable/)
  await reject(call('refund', [deployer, id]), /not refundable/)
  await send(call('accept', [id]))
  await reject(call('accept', [id]), /not payable/)
  assert.deepEqual(await balances(), [payer - amount, recipient + amount, locked, pool])
  const next = id + 1n
  await send(post(next))
  const deadline = (await read('tasks', deployer, next))[1]
  await client.setNextBlockTimestamp({ timestamp: deadline })
  await client.mine({ blocks: 1 })
  assert.equal((await client.getBlock()).timestamp, deadline)
  await reject(call('accept', [next]), /not payable/)
  await reject(call('refund', [deployer, id]), /not refundable/)
  await client.simulateContract(call('refund', [deployer, next], other))
  await send(call('refund', [deployer, next], other))
  await reject(call('refund', [deployer, next]), /not refundable/)
  await reject(call('accept', [next]), /not payable/)
  assert.deepEqual(await balances(), [payer - amount, recipient + amount, locked, pool])
  console.log(label, '托管、验收、到期原路退款、重复操作拦截、资金池隔离通过')
}
