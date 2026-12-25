// 用专用测试账户验证真实 Sepolia 上的 Aave 页面存取及回执匹配。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createPublicClient, createWalletClient, formatEther, hexToString, http, parseEther } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { aaveBalances, aaveSepolia, checkSepoliaAave, readAaveReceipt } from '../packages/chain/sepolia-aave.ts'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'

const cfg = sepoliaConfig()
assert(!cfg.rehearsal, '只允许真实 Sepolia 测试网')
const { deployer } = JSON.parse(readFileSync(cfg.deploymentFile))
const account = privateKeyToAccount(process.env.YD_SEPOLIA_PRIVATE_KEY)
assert.equal(account.address, deployer, '只允许仓库登记的 Sepolia 测试账户')
const transport = http(cfg.rpcUrl, { timeout: 12000, retryCount: 1 })
const chain = createPublicClient({ chain: sepolia, transport, cacheTime: 0 })
const signer = createWalletClient({ account, chain: sepolia, transport })
await checkSepoliaAave(chain)
assert.doesNotMatch(await chain.request({ method: 'web3_clientVersion' }), /anvil|hardhat/i)

const input = '0.0001'
const amount = parseEther(input)
const port = '3105'
const origin = 'http://127.0.0.1:' + port
const env = {
  ...process.env, PORT: port, YD_AUTH_MODE: 'wallet', YD_MODE: 'SIM', YD_APP_ORIGIN: origin,
  YD_AUTH_CHAIN_ID: String(sepolia.id), YD_TEST_BUILD: 'yes', YD_DB: 'aave-test-' + randomUUID(),
}
delete env.YD_SEPOLIA_PRIVATE_KEY
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], {
  env, stdio: 'inherit',
})
const exited = once(server, 'exit')
let browser
const hashes = []

try {
  for (let i = 0; ; i++) {
    assert(i < 80 && server.exitCode === null, '测试站未就绪')
    if (await fetch(origin + '/api/auth/session').then((r) => r.ok).catch(() => false)) break
    await sleep(250)
  }
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ baseURL: origin })
  await page.exposeFunction('testAaveRpc', async (method, params = []) => {
    if (method === 'personal_sign') {
      assert.equal(params[1], account.address)
      return account.signMessage({ message: hexToString(params[0]) })
    }
    if (method === 'eth_sendTransaction') {
      const [tx] = params
      assert.equal(tx.from.toLowerCase(), account.address.toLowerCase())
      assert([aaveSepolia.gateway, aaveSepolia.aWeth].some((address) => address.toLowerCase() === tx.to.toLowerCase()))
      const value = BigInt(tx.value || '0')
      assert(value === 0n || (value === amount && tx.to.toLowerCase() === aaveSepolia.gateway.toLowerCase()))
      const hash = await signer.sendTransaction({ to: tx.to, data: tx.data, value })
      hashes.push(hash)
      console.log('Broadcast', hash)
      return hash
    }
    return chain.request({ method, params })
  })
  await page.addInitScript((address) => {
    window.ethereum = {
      async request({ method, params }) {
        if (['eth_accounts', 'eth_requestAccounts'].includes(method)) return [address]
        return window.testAaveRpc(method, params)
      },
    }
  }, account.address)

  await page.goto('/wallet/aave')
  await page.getByRole('button', { name: '签名登录', exact: true }).click()
  await page.getByRole('heading', { name: 'Aave V3 存取', exact: true }).waitFor()
  const amountField = page.getByLabel('数量（ETH）')
  const supply = page.getByRole('button', { name: '存入 Aave', exact: true })
  await amountField.fill('0')
  await supply.click()
  await page.getByText('数量必须大于零。', { exact: true }).waitFor()
  assert.equal(hashes.length, 0)

  const before = await aaveBalances(chain, account.address)
  assert(before.eth > amount)
  /** name 为回执链接名称，action 为存入或提取，返回核验通过的链上回执。 */
  async function receipt(name, action) {
    try {
      const link = page.getByRole('link', { name, exact: true })
      await link.waitFor({ timeout: 180000 })
      const hash = (await link.getAttribute('href')).split('/').pop()
      const mined = await chain.getTransactionReceipt({ hash })
      assert.equal(readAaveReceipt(mined, account.address, action, amount), amount)
      console.log('PASS', action, hash, formatEther(amount), 'ETH')
      return mined
    } catch (error) {
      console.log(await page.getByRole('status').allTextContents())
      throw error
    }
  }

  await amountField.fill(input)
  await supply.click()
  const supplied = await receipt('查看存入回执', 'supply')
  const funded = await aaveBalances(chain, account.address)
  assert.equal(before.eth - funded.eth, amount + supplied.gasUsed * supplied.effectiveGasPrice)
  assert(funded.supplied >= before.supplied + amount - 1n)
  await page.reload()
  await page.getByText(/Aave 持仓 .* aWETH/).waitFor()
  const startWithdraw = hashes.length
  await page.getByRole('button', { name: '取回到钱包', exact: true }).click()
  await receipt('查看取回回执', 'withdraw')
  const costs = await Promise.all(hashes.slice(startWithdraw).map((hash) => chain.getTransactionReceipt({ hash })))
  const after = await aaveBalances(chain, account.address)
  assert.equal(after.eth - funded.eth, amount - costs.reduce((total, tx) => total + tx.gasUsed * tx.effectiveGasPrice, 0n))
  assert(after.supplied < funded.supplied)
  console.log('PASS ETH 入账、aWETH 持仓和 Gas 对账')
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM')
  await exited
}
