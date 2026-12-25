// 验证平台指定作者任务的发单、交付、结算和退款，使用独立站点数据库。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createPublicClient, createWalletClient, erc20Abi, hexToString, http } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'

const cfg = sepoliaConfig()
const deployment = JSON.parse(readFileSync(cfg.deploymentFile))
const payer = privateKeyToAccount(process.env.YD_SEPOLIA_PRIVATE_KEY)
assert.equal(payer.address, deployment.deployer, '请使用部署清单对应的专用 Sepolia 测试账户')
const author = privateKeyToAccount(generatePrivateKey())
const transport = http(cfg.rpcUrl, { timeout: 15000, retryCount: 1 })
const chain = createPublicClient({ chain: sepolia, transport, cacheTime: 0 })
const signer = createWalletClient({ account: payer, chain: sepolia, transport })
assert.equal(await chain.getChainId(), sepolia.id)
if (!cfg.rehearsal) assert.doesNotMatch(await chain.request({ method: 'web3_clientVersion' }), /anvil|hardhat/i)
assert((await chain.getBalance({ address: payer.address })) > 0n, '测试发单账户缺少 Gas')

const port = '3103'
const origin = 'http://127.0.0.1:' + port
const env = {
  ...process.env,
  PORT: port,
  YD_AUTH_MODE: 'wallet',
  YD_MODE: 'SIM',
  YD_APP_ORIGIN: origin,
  YD_AUTH_CHAIN_ID: String(sepolia.id),
  YD_TEST_BUILD: 'yes',
  YD_DB: 'escrow-test-' + randomUUID(),
}
delete env.YD_SEPOLIA_PRIVATE_KEY
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], {
  env, stdio: 'inherit',
})
const exited = once(server, 'exit')
let browser

/** 在浏览器中注入测试钱包 account，并完成平台签名登录。 */
async function walletPage(account) {
  const page = await browser.newPage({ baseURL: origin })
  await page.exposeFunction('walletRpc', async (method, params = []) => {
    if (method === 'personal_sign') {
      assert.equal(params[1], account.address)
      return account.signMessage({ message: hexToString(params[0]) })
    }
    if (method === 'eth_sendTransaction') {
      const [tx] = params
      assert.equal(account.address, payer.address)
      assert.equal(tx.from.toLowerCase(), payer.address.toLowerCase())
      assert([deployment.yd.toLowerCase(), deployment.taskEscrow.toLowerCase()].includes(tx.to.toLowerCase()))
      return signer.sendTransaction({ to: tx.to, data: tx.data })
    }
    return chain.request({ method, params })
  })
  await page.addInitScript((address) => {
    window.ethereum = {
      async request({ method, params }) {
        if (['eth_accounts', 'eth_requestAccounts'].includes(method)) return [address]
        return window.walletRpc(method, params)
      },
    }
  }, account.address)
  await page.goto('/tasks/onchain')
  await page.getByRole('button', { name: '签名登录', exact: true }).click()
  await page.getByRole('heading', { name: 'Sepolia 定向任务', exact: true }).waitFor()
  return page
}

/** 读取发单人、作者及托管三方余额用于结算对比。 */
async function balances() {
  const { number: blockNumber } = await chain.getBlock()
  return Promise.all([payer.address, author.address, deployment.taskEscrow].map((account) =>
    chain.readContract({ address: deployment.yd, abi: erc20Abi, functionName: 'balanceOf', args: [account], blockNumber }),
  ))
}

try {
  for (let i = 0; ; i++) {
    assert(server.exitCode === null && i < 80, '测试应用未就绪')
    if (await fetch(origin + '/api/auth/session').then((r) => r.ok).catch(() => false)) break
    await sleep(250)
  }
  browser = await chromium.launch({ channel: 'chrome' })
  const a = await walletPage(payer)
  const b = await walletPage(author)
  const before = await balances()
  assert(before[0] >= 2n)

  for (const kind of ['付款', '退款']) {
    const pay = kind === '付款'
    await a.goto('/tasks/onchain')
    await a.getByLabel('任务标题').fill('Sepolia 验收 ' + kind)
    await a.getByLabel('指定作者钱包').fill(author.address)
    await a.getByLabel('任务要求').fill('验证双账号交付和链上结算。')
    await a.getByLabel('验收期限（分钟）').fill(pay ? '10' : '1')
    await a.getByRole('button', { name: '创建托管草稿' }).click()
    await a.getByRole('heading', { name: '草稿 · 1 YD' }).waitFor()
    const order = a.url()
    await b.goto(order)
    await b.getByText('任务不存在或无权查看。', { exact: true }).waitFor()
    await a.getByRole('button', { name: '授权并托管 1 YD' }).click()
    await a.getByRole('heading', { name: '已托管 · 1 YD' }).waitFor({ timeout: 240000 })
    const post = await a.getByText(/^托管交易 /).locator('code').innerText()
    console.log(kind, '托管', post)
    assert.deepEqual(await balances(), pay
      ? [before[0] - 1n, before[1], before[2] + 1n]
      : [before[0] - 2n, before[1] + 1n, before[2] + 1n])

    if (pay) {
      await b.reload()
      await b.getByLabel('交付内容').fill('B 已完成任务。')
      await b.getByRole('button', { name: '提交交付' }).click()
      await a.getByText('B 已完成任务。', { exact: true }).waitFor()
    }
    await a.getByRole('button', { name: pay ? '验收付款' : '超时退款' }).click({ timeout: 180000 })
    const heading = pay ? '已付款 · 1 YD' : '已退款 · 1 YD'
    await a.getByRole('heading', { name: heading }).waitFor({ timeout: 240000 })
    const settled = await a.getByText(/^结算交易 /).locator('code').innerText()
    await a.reload()
    await a.getByRole('heading', { name: heading }).waitFor()
    await b.reload()
    await b.getByRole('heading', { name: heading }).waitFor()
    assert.deepEqual(await balances(), [before[0] - 1n, before[1] + 1n, before[2]])
    console.log('PASS', kind, settled, '双钱包刷新后状态一致；发单人 -1 YD、作者 +1 YD、合约余额恢复')
  }
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM')
  await exited
}
