// 为 Sepolia 的 YD/MockUSDC 单池设初始价格并补充测试流动性。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  createPublicClient, createWalletClient, encodeFunctionData, erc20Abi, getAddress, http,
  parseAbi, parseEventLogs, zeroAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { getSwapPool, poolAbi, quoteSwap, swapFee, swapTokens, uniswapSepolia } from '../packages/chain/sepolia-swap.ts'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'

const cfg = sepoliaConfig()
assert(!cfg.rehearsal, '此脚本仅供真实 Sepolia 测试网')
const deployment = JSON.parse(readFileSync(cfg.deploymentFile))
const account = privateKeyToAccount(process.env.YD_SEPOLIA_PRIVATE_KEY)
assert.equal(account.address, deployment.deployer, '仅使用原部署清单的专用测试账户')
assert.equal(getAddress(deployment.yd), swapTokens.yd.address)
assert.equal(getAddress(deployment.usd), swapTokens.usd.address)
const transport = http(cfg.rpcUrl, { timeout: 12000, retryCount: 1 })
const client = createPublicClient({ chain: sepolia, transport, cacheTime: 0 })
const wallet = createWalletClient({ chain: sepolia, account, transport })
assert.equal(await client.getChainId(), sepolia.id)
assert.doesNotMatch(await client.request({ method: 'web3_clientVersion' }), /anvil|hardhat/i)
const positionAbi = parseAbi([
  'function createAndInitializePoolIfNecessary(address token0,address token1,uint24 fee,uint160 sqrtPriceX96) payable returns (address pool)',
  'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline) params) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
  'function multicall(bytes[] data) payable returns (bytes[] results)',
  'event IncreaseLiquidity(uint256 indexed tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
])
const token0 = swapTokens.usd.address
const token1 = swapTokens.yd.address
assert(token0.toLowerCase() < token1.toLowerCase())
const amount0Desired = 1000n * 10n ** 6n
const amount1Desired = 1000n
// 初始价格为 1 MockUSDC 兑 1 YD，按 token1/token0 的最小单位表示。
const sqrtPriceX96 = (2n ** 96n) / 1000n
const positions = { address: uniswapSepolia.positions, abi: positionAbi }
// pool 为要检查的 V3 池地址。
const liquidity = async (pool) => client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' })
let pool = await getSwapPool(client)

/** 提交交易描述 call，并等待成功回执。 */
async function send(call) {
  const { request } = await client.simulateContract({ ...call, account: account.address })
  const hash = await wallet.writeContract({ ...request, account })
  console.log(call.functionName, hash)
  const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 2, timeout: 180000 })
  assert.equal(receipt.status, 'success')
  return receipt
}

if (pool === zeroAddress || !(await liquidity(pool))) {
  if (pool !== zeroAddress) {
    const [price] = await client.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' })
    assert(price === 0n || price === sqrtPriceX96, '已有池子的初始价格不同，请核对后再补充流动性')
  }
  for (const [token, amount] of [[token0, amount0Desired], [token1, amount1Desired]]) {
    const erc = { address: token, abi: erc20Abi }
    assert((await client.readContract({ ...erc, functionName: 'balanceOf', args: [account.address] })) >= amount)
    if ((await client.readContract({ ...erc, functionName: 'allowance', args: [account.address, positions.address] })) !== amount) {
      await send({ ...erc, functionName: 'approve', args: [positions.address, amount] })
    }
  }
  const { timestamp } = await client.getBlock()
  const data = [
    encodeFunctionData({ abi: positionAbi, functionName: 'createAndInitializePoolIfNecessary',
      args: [token0, token1, swapFee, sqrtPriceX96] }),
    encodeFunctionData({ abi: positionAbi, functionName: 'mint', args: [{
      token0, token1, fee: swapFee, tickLower: -887220, tickUpper: 887220,
      amount0Desired, amount1Desired, amount0Min: amount0Desired * 99n / 100n,
      amount1Min: amount1Desired * 99n / 100n, recipient: account.address, deadline: timestamp + 300n,
    }] }),
  ]
  const receipt = await send({ ...positions, functionName: 'multicall', args: [data] })
  const [position] = parseEventLogs({ abi: positionAbi, eventName: 'IncreaseLiquidity',
    logs: receipt.logs.filter((log) => log.address.toLowerCase() === positions.address.toLowerCase()) })
  assert(position?.args.liquidity > 0n)
  console.log('LP position', String(position.args.tokenId), 'MockUSDC raw', String(position.args.amount0), 'YD', String(position.args.amount1))
  pool = await getSwapPool(client)
}
assert.notEqual(pool, zeroAddress)
assert((await liquidity(pool)) > 0n)
const ydQuote = await quoteSwap(client, 'yd', 4n)
const usdQuote = await quoteSwap(client, 'usd', 2000000n)
assert.equal(ydQuote.pool, pool)
assert.equal(usdQuote.pool, pool)
console.log('Pool', pool, 'quotes (raw output)', String(ydQuote.amountOut), String(usdQuote.amountOut))
