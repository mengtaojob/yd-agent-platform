// 用专用测试账户部署 Sepolia 演示合约，分步更新部署清单。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, formatEther, getAddress, http, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'
import { compile } from './compile-contracts.mjs'

const { directory, deploymentFile, rehearsal, rpcUrl } = sepoliaConfig()
const key = process.env.YD_SEPOLIA_PRIVATE_KEY
assert(typeof key === 'string' && /^0x[0-9a-fA-F]{64}$/.test(key), '缺少专用测试账户的签名配置')
const account = privateKeyToAccount(key)
const transport = http(rpcUrl, { timeout: 10000 })
const client = createPublicClient({ chain: sepolia, transport, cacheTime: 0 })
const wallet = createWalletClient({ chain: sepolia, account, transport })
assert.equal(await client.getChainId(), sepolia.id, 'RPC 未连接到 Sepolia 链号')
if (!rehearsal) {
  const clientName = await client.request({ method: 'web3_clientVersion' })
  assert(!/anvil|hardhat/i.test(clientName), '远程部署模式禁止使用模拟节点')
}
const balance = await client.getBalance({ address: account.address })
console.log('部署账户', account.address, 'Gas 余额', formatEther(balance), 'ETH')
if (!existsSync(deploymentFile)) assert(balance > 0n, '部署账户缺少 Sepolia 测试 ETH')

mkdirSync(directory, { recursive: true })
const lock = directory + '/deploy.lock'
writeFileSync(lock, String(process.pid), { flag: 'wx' })
process.on('exit', () => unlinkSync(lock))
const deployment = existsSync(deploymentFile)
  ? JSON.parse(readFileSync(deploymentFile, 'utf8'))
  : { chainId: sepolia.id, rehearsal, deployer: account.address, transactions: {}, ready: false }
assert.equal(deployment.chainId, sepolia.id)
assert.equal(deployment.rehearsal, rehearsal)
assert.equal(deployment.deployer, account.address, '重新运行部署时须使用原测试账户')
/** 写入当前部署进度，供中断后恢复。 */
function persist() {
  const temporary = deploymentFile + '.tmp'
  writeFileSync(temporary, JSON.stringify(deployment, null, 2) + '\n')
  renameSync(temporary, deploymentFile)
}
const contracts = compile((await import('solc')).default)
const tokenInfo = parseAbi(['function totalSupply() view returns (uint256)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'])
const newToken = contracts.DemoToken
/** step 为清单步骤名，send 为首次执行时返回哈希的发送函数。 */
async function confirm(step, send) {
  let hash = deployment.transactions[step]
  if (!hash) {
    hash = await send()
    deployment.transactions[step] = hash
    persist()
    console.log(step, hash)
  }
  const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 1, timeout: 180000 })
  assert.equal(receipt.status, 'success', step + ' 交易执行失败，请检查交易回执')
  return receipt
}
/** 部署产物 contract，args 为构造参数，step 为清单中的步骤名。 */
async function deploy(step, contract, args) {
  const receipt = await confirm(step, () => wallet.deployContract({
    abi: contract.abi, bytecode: '0x' + contract.evm.bytecode.object, args,
  }))
  assert(receipt.contractAddress && await client.getCode({ address: receipt.contractAddress }), step + ' 缺少合约代码')
  return getAddress(receipt.contractAddress)
}
if (process.argv.includes('--tasks-only')) {
  const { yd, usd, nexus } = deployment
  assert(deployment.ready && yd && usd && nexus, '请先提供已完成的核心部署清单')
  for (const [functionName, address] of [['yd', yd], ['usd', usd]]) {
    assert.equal(await client.readContract({ address: nexus, abi: contracts.Nexus.abi, functionName }), address)
  }
  const escrow = compile((await import('solc')).default, 'TaskEscrow.sol').TaskEscrow
  const taskEscrow = await deploy('TaskEscrow', escrow, [yd, usd])
  for (const [functionName, address] of [['yd', yd], ['usd', usd]]) {
    assert.equal(await client.readContract({ address: taskEscrow, abi: escrow.abi, functionName }), address)
  }
  deployment.taskEscrow = taskEscrow
  persist()
  console.log('任务托管已部署并核对资产', taskEscrow)
} else {
  const usd = await deploy('MockUSDC', newToken, ['MockUSDC', 6, 1000000000000n])
  const yd = await deploy('YD', newToken, ['YD', 0, 1000000n])
  const nexus = await deploy('Nexus', contracts.Nexus, [usd, yd, 100000000n])
  // functionName 为要读取的 Nexus 无参方法。
  const readNexus = (functionName) => client.readContract({ address: nexus, abi: contracts.Nexus.abi, functionName })
  const vault = await readNexus('vault')
  assert(await client.getCode({ address: vault }), '金库未部署')
  assert.equal(await readNexus('scheduler'), account.address)
  assert.equal(await readNexus('usd'), usd)
  assert.equal(await readNexus('yd'), yd)
  // address 为代币收款方，amount 为最小单位金额。
  const tokenTransfer = (address, amount) => wallet.writeContract({
    address, abi: newToken.abi, functionName: 'transfer', args: [nexus, amount],
  })
  await confirm('fundYD', () => tokenTransfer(yd, 100500n))
  await confirm('fundMockUSDC', () => tokenTransfer(usd, 100000000n))
  // address 为代币合约，functionName 与 args 为读取方法和 ABI 参数。
  const tokenRead = (address, functionName, args = []) =>
    client.readContract({ address, abi: tokenInfo, functionName, args })
  assert.equal(await tokenRead(yd, 'totalSupply'), 1000000n)
  assert.equal(await tokenRead(yd, 'decimals'), 0)
  assert.equal(await tokenRead(yd, 'balanceOf', [nexus]), await readNexus('rewards') + await readNexus('dao'))
  assert.equal(await tokenRead(usd, 'balanceOf', [nexus]), await readNexus('yieldReserve'))
  Object.assign(deployment, { usd, yd, nexus, vault, ready: true })
  persist()
  console.log(rehearsal ? '独立本机演练部署完成' : 'Sepolia 部署完成', { usd, yd, nexus, vault })
}
