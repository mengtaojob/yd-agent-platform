// 用专用测试账户验证真实 Sepolia 上的双向报价、兑换和转账结果。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createPublicClient, createWalletClient, hexToString, http, parseEventLogs } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { getSwapPool, poolAbi, swapBalances, swapTokens, uniswapSepolia } from '../packages/chain/sepolia-swap.ts'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'

const cfg = sepoliaConfig()
assert(!cfg.rehearsal)
const { deployer } = JSON.parse(readFileSync(cfg.deploymentFile))
const account = privateKeyToAccount(process.env.YD_SEPOLIA_PRIVATE_KEY)
assert.equal(account.address, deployer, '请使用原 Sepolia 部署专用测试账户')
const transport = http(cfg.rpcUrl, { timeout: 12000, retryCount: 1 })
const chain = createPublicClient({ chain: sepolia, transport, cacheTime: 0 })
const signer = createWalletClient({ account, chain: sepolia, transport })
assert.equal(await chain.getChainId(), sepolia.id)
assert.doesNotMatch(await chain.request({ method: 'web3_clientVersion' }), /anvil|hardhat/i)
const pool = await getSwapPool(chain)
assert((await chain.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' })) > 0n)
const port = '3104'
const origin = 'http://127.0.0.1:' + port
const env = {
  ...process.env, PORT: port, YD_AUTH_MODE: 'wallet', YD_MODE: 'SIM', YD_APP_ORIGIN: origin,
  YD_AUTH_CHAIN_ID: String(sepolia.id), YD_TEST_BUILD: 'yes', YD_DB: 'swap-test-' + randomUUID(),
}
delete env.YD_SEPOLIA_PRIVATE_KEY
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], {
  env, stdio: 'inherit',
})
const exited = once(server, 'exit')
let browser
try {
  for (let i = 0; ; i++) {
    assert(i < 80 && server.exitCode === null, '测试站未就绪')
    if (await fetch(origin + '/api/auth/session').then((r) => r.ok).catch(() => false)) break
    await sleep(250)
  }
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ baseURL: origin })
  await page.exposeFunction('testSwapRpc', async (method, params = []) => {
    if (method === 'personal_sign') {
      assert.equal(params[1], account.address)
      return account.signMessage({ message: hexToString(params[0]) })
    }
    if (method === 'eth_sendTransaction') {
      const [tx] = params
      assert.equal(tx.from.toLowerCase(), account.address.toLowerCase())
      assert([swapTokens.yd.address, swapTokens.usd.address, uniswapSepolia.router]
        .some((address) => address.toLowerCase() === tx.to.toLowerCase()))
      assert(!tx.value || BigInt(tx.value) === 0n)
      const hash = await signer.sendTransaction({ to: tx.to, data: tx.data })
      console.log('Broadcast', hash)
      return hash
    }
    return chain.request({ method, params })
  })
  await page.addInitScript((address) => {
    window.ethereum = {
      async request({ method, params }) {
        if (['eth_accounts', 'eth_requestAccounts'].includes(method)) return [address]
        return window.testSwapRpc(method, params)
      },
    }
  }, account.address)
  await page.goto('/wallet/swap')
  await page.getByRole('button', { name: '签名登录', exact: true }).click()
  await page.getByRole('heading', { name: 'Sepolia 兑换', exact: true }).waitFor()
  const quote = page.getByRole('button', { name: '获取报价' })
  await page.getByLabel('支付数量（YD）').fill('1.5')
  await quote.click()
  await page.getByText('YD 只支持整数。', { exact: true }).waitFor()

  for (const [asset, amount, units] of [['yd', '4', 4n], ['usd', '2', 2000000n]]) {
    const from = swapTokens[asset]
    const receive = asset === 'yd' ? 'usd' : 'yd'
    const before = await swapBalances(chain, account.address)
    await page.getByLabel('兑换方向').selectOption(asset)
    await page.getByLabel('支付数量（' + from.symbol + '）').fill(amount)
    await quote.click()
    await page.getByText(/预计收到.*最少收到/).waitFor()
    await page.getByRole('button', { name: '确认兑换', exact: true }).click()
    const tx = page.getByRole('link', { name: '查看兑换回执', exact: true })
    try {
      await tx.waitFor({ timeout: 180000 })
    } catch (error) {
      console.log(await page.getByRole('status').allTextContents())
      throw error
    }
    const hash = (await tx.getAttribute('href')).split('/').pop()
    const receipt = await chain.getTransactionReceipt({ hash })
    assert.equal(receipt.status, 'success')
    assert.equal(receipt.to?.toLowerCase(), uniswapSepolia.router.toLowerCase())
    const listed = parseEventLogs({ abi: poolAbi, eventName: 'Swap',
      logs: receipt.logs.filter((log) => log.address.toLowerCase() === pool.toLowerCase()) })
    assert.equal(listed.length, 1)
    const { amount0, amount1, recipient } = listed[0].args
    assert.equal(recipient, account.address)
    const paid = asset === 'yd' ? amount1 : amount0
    const received = asset === 'yd' ? -amount0 : -amount1
    assert.equal(paid, units)
    assert(received > 0n)
    const after = await swapBalances(chain, account.address)
    assert.equal(before[asset] - after[asset], paid)
    assert.equal(after[receive] - before[receive], received)
    console.log('PASS', from.symbol, '→', swapTokens[receive].symbol, hash, 'received raw units', String(received))
  }
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM')
  await exited
}
