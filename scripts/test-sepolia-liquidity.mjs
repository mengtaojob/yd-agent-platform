// 仅使用浏览器注入的模拟 RPC 和临时登录账户，不广播到任何网络。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  erc20Abi,
  hexToString,
  numberToHex,
  zeroAddress,
  zeroHash,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { factoryAbi, poolAbi, swapTokens } from '../packages/chain/sepolia-swap.ts'
import { manager, positionAbi } from '../packages/chain/sepolia-liquidity.ts'

import { holdingsAbi } from '../packages/chain/sepolia-positions.ts'

const owner = privateKeyToAccount(generatePrivateKey())
const pool = '0x56832B031BB0f91079831bA588F9e6579B3f57F8'
const port = '3106'
const origin = 'http://127.0.0.1:' + port
const env = {
  ...process.env,
  PORT: port,
  YD_AUTH_MODE: 'wallet',
  YD_MODE: 'SIM',
  YD_APP_ORIGIN: origin,
  YD_AUTH_CHAIN_ID: '11155111',
  YD_TEST_BUILD: 'yes',
  YD_DB: 'lp-test-' + randomUUID(),
}
const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port],
  { env, stdio: 'inherit' },
)
const exited = once(server, 'exit')
const approved = { usd: 0n, yd: 0n }
const sent = []
const data = encodeAbiParameters(
  [{ type: 'uint128' }, { type: 'uint256' }, { type: 'uint256' }],
  [1992n, 1984080n, 2n],
)
const logs = ['Transfer', 'IncreaseLiquidity'].map((eventName, i) => ({
  address: manager,
  topics: encodeEventTopics({
    abi: positionAbi,
    eventName,
    args: { from: zeroAddress, to: owner.address, tokenId: 42n },
  }),
  data: i ? data : '0x',
  logIndex: numberToHex(i),
  transactionIndex: '0x0',
  blockNumber: '0x1',
  blockHash: zeroHash,
}))
let browser, page
let mining = false
let holder = owner.address
let fees = 0n
let withdrawn = false
function payoutLogs(remove) {
  const amount = remove ? 1984079n : 500n
  const yd = remove ? 1n : 0n
  const event = (eventName, types, values) => ({
    ...logs[1],
    topics: encodeEventTopics({ abi: holdingsAbi, eventName, args: { tokenId: 42n } }),
    data: encodeAbiParameters(
      types.map((type) => ({ type })),
      values,
    ),
  })
  const transfer = (address, value) => ({
    ...logs[1],
    address,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: 'Transfer',
      args: { from: pool, to: owner.address },
    }),
    data: numberToHex(value, { size: 32 }),
  })
  return [
    event('Collect', ['address', 'uint256', 'uint256'], [owner.address, amount, yd]),
    transfer(swapTokens.usd.address, amount),
    ...(remove
      ? [
          event('DecreaseLiquidity', ['uint128', 'uint256', 'uint256'], [1992n, amount, yd]),
          transfer(swapTokens.yd.address, yd),
        ]
      : []),
  ]
}
try {
  for (let i = 0; i < 80; i++) {
    if (
      await fetch(origin + '/api/auth/session')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
    await sleep(250)
  }
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(8000)
  await page.exposeFunction('liquidityRpc', async (method, params = []) => {
    if (method === 'personal_sign') return owner.signMessage({ message: hexToString(params[0]) })
    if (method === 'eth_chainId') return '0xaa36a7'
    if (method === 'eth_getLogs') return logs.map((log) => ({ ...log, transactionHash: zeroHash }))
    if (method === 'eth_blockNumber') return '0x1'
    if (method === 'eth_getBlockByNumber')
      return { timestamp: '0x1000', number: '0x1', transactions: [], hash: zeroHash }
    if (method === 'eth_getTransactionReceipt' && sent.at(-1) === 'mint' && !mining) return null
    if (method === 'eth_getTransactionReceipt')
      return {
        transactionHash: params[0],
        blockNumber: '0x1',
        blockHash: zeroHash,
        status: '0x1',
        logs: ['mint', 'increase'].includes(sent.at(-1))
          ? logs
          : ['collect', 'withdraw'].includes(sent.at(-1))
            ? payoutLogs(withdrawn)
            : [],
      }
    assert(['eth_call', 'eth_sendTransaction'].includes(method), method)
    const [tx] = params
    const { functionName, args } = decodeFunctionData({
      abi: [...erc20Abi, ...factoryAbi, ...poolAbi, ...positionAbi, ...holdingsAbi],
      data: tx.data,
    })
    if (method === 'eth_sendTransaction') {
      assert.equal(tx.from.toLowerCase(), owner.address.toLowerCase())
      if (functionName === 'approve') {
        const asset = tx.to.toLowerCase() === swapTokens.usd.address.toLowerCase() ? 'usd' : 'yd'
        assert.equal(tx.to.toLowerCase(), swapTokens[asset].address.toLowerCase())
        assert.deepEqual(args, [manager, asset === 'yd' ? 2n : 1984127n])
        approved[asset] = args[1]
        sent.push(asset)
      } else if (functionName === 'increaseLiquidity') {
        assert.equal(args[0].tokenId, 42n)
        sent.push('increase')
      } else if (functionName === 'multicall') {
        const calls = args[0].map((data) => decodeFunctionData({ abi: holdingsAbi, data }))
        assert.equal(calls.at(-1).functionName, 'collect')
        assert.equal(calls.at(-1).args[0].recipient, owner.address)
        if (calls.length === 2) {
          assert.equal(calls[0].functionName, 'decreaseLiquidity')
          assert.equal(calls[0].args[0].amount1Min, 1n)
          assert.equal(calls[0].args[0].liquidity, 1992n)
          withdrawn = true
        }
        fees = 0n
        sent.push(withdrawn ? 'withdraw' : 'collect')
      } else {
        assert.equal(functionName, 'mint')
        assert.equal(tx.to.toLowerCase(), manager.toLowerCase())
        assert.equal(args[0].recipient, owner.address)
        assert.equal(args[0].amount1Min, 2n)
        assert.equal(args[0].deadline, 4396n)
        sent.push('mint')
      }
      return numberToHex(sent.length, { size: 32 })
    }
    const asset = tx.to.toLowerCase() === swapTokens.usd.address.toLowerCase() ? 'usd' : 'yd'
    if (functionName === 'allowance') assert.deepEqual(args, [owner.address, manager])
    const result = {
      getPool: pool,
      slot0: [79544446240551651529174649n, 0, 0, 0, 0, 0, true],
      balanceOf:
        tx.to.toLowerCase() === manager.toLowerCase()
          ? BigInt(sent.includes('mint'))
          : asset === 'usd'
            ? 2973161n
            : 5n,
      tokenOfOwnerByIndex: 42n,
      positions: [
        0n,
        zeroAddress,
        swapTokens.usd.address,
        swapTokens.yd.address,
        3000,
        -887220,
        887220,
        withdrawn ? 0n : 1992n,
        0n,
        0n,
        0n,
        0n,
      ],
      liquidity: 1001992n,
      decreaseLiquidity: [1984079n, 1n],
      collect: [fees, 0n],
      ownerOf: holder,
      increaseLiquidity: [1992n, 1984080n, 2n],
      multicall: [],
      allowance: approved[asset],
      mint: [42n, 1992n, 1984080n, 2n],
    }[functionName]
    return encodeFunctionResult({
      abi: [...erc20Abi, ...factoryAbi, ...poolAbi, ...positionAbi, ...holdingsAbi],
      functionName,
      result,
    })
  })
  await page.addInitScript((address) => {
    window.ethereum = {
      request: ({ method, params }) =>
        ['eth_accounts', 'eth_requestAccounts'].includes(method)
          ? [address]
          : window.liquidityRpc(method, params),
    }
  }, owner.address)
  await page.goto('/wallet')
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('签名登录').click()
  await page.getByText('我的流动性仓位', { exact: true }).first().click()
  await page.getByText('当前钱包暂无该池仓位').waitFor()
  await page.getByText('添加流动性', { exact: true }).first().click()
  await page.getByText('1.984127 MockUSDC', { exact: true }).waitFor()
  const input = page.getByLabel('投入 YD（正整数）')
  await input.fill('1.5')
  assert(await button('授权 MockUSDC').isDisabled())
  await input.fill('6')
  assert(await button('授权 MockUSDC').isDisabled())
  await input.fill('2')
  await button('授权 MockUSDC').click()
  await page.getByText('MockUSDC 授权交易已确认。').waitFor()
  assert.deepEqual(sent, ['usd'])
  approved.usd = 2000000n
  await page.reload()
  await page.getByText('无需重复授权').waitFor()
  await button('授权 YD').click()
  await page.getByText('YD 授权交易已确认。').waitFor()
  assert.deepEqual(sent, ['usd', 'yd'])
  await button('3. 创建仓位').click()
  await button('核对已提交交易').waitFor()
  await page.reload()
  await button('核对已提交交易').waitFor()
  mining = true
  await button('核对已提交交易').click()
  await page.getByText(/仓位 #42 创建成功，实际投入 1.98408 MockUSDC 和 2 YD/).waitFor()
  assert.deepEqual(sent, ['usd', 'yd', 'mint'])
  await page.getByText('我的流动性仓位', { exact: true }).click()
  await page.getByText('仓位 #42', { exact: true }).waitFor()
  await page.getByText('1.98408', { exact: true }).waitFor()
  await page.getByText('1.984079', { exact: true }).waitFor()
  await page.getByText('待领取手续费', { exact: true }).waitFor()
  assert.deepEqual(sent, ['usd', 'yd', 'mint'])
  assert(await button('领取手续费').isDisabled())
  await button('全部撤回').click()
  await button('取消').click()
  assert.equal(sent.length, 3)
  await page.getByText('追加流动性', { exact: true }).click()
  holder = zeroAddress
  await button('3. 追加到仓位 #42').click()
  await page.getByText('仓位不属于当前登录钱包。').waitFor()
  assert.equal(sent.length, 3)
  holder = owner.address
  await button('3. 追加到仓位 #42').click()
  await page.getByText(/仓位 #42 追加成功/).waitFor()
  fees = 500n
  await page.getByText('我的流动性仓位', { exact: true }).click()
  await button('领取手续费').click()
  await button('确认领取').click()
  await page.getByText(/领取成功，收到 0.0005 MockUSDC/).waitFor()
  await button('全部撤回').click()
  await button('确认全部撤回').click()
  await page.getByText(/撤回成功，收到 1.984079 MockUSDC 和 1 YD/).waitFor()
  await page.getByText('已撤出', { exact: true }).waitFor()
  assert.deepEqual(sent, ['usd', 'yd', 'mint', 'increase', 'collect', 'withdraw'])
  console.log('PASS 分步建仓、回执恢复、持仓查询、归属校验、追加、领取和全部撤回')
} catch (e) {
  if (page) console.error((await page.locator('body').innerText()).slice(-550))
  throw e
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM')
  await exited
}
