// 用独立 Anvil 和浏览器注入钱包验证连接、签名登录及链上 YD 转账。
import assert from 'node:assert/strict'
import { chromium, request } from 'playwright'
import { createWalletClient, hexToString, http } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'
import { anvilPort, anvilRpcUrl } from '../packages/storage/anvil.mjs'
import { client, deployment, guard, query, write } from './chain.mjs'

assert.equal(process.env.YD_ISOLATED, 'yes')
assert.notEqual(anvilPort, 8545, '请使用独立 Anvil 端口和工作目录')
await guard()
const origin = 'http://127.0.0.1:' + (process.env.PORT || 3209)
const account = privateKeyToAccount(generatePrivateKey())
const other = privateKeyToAccount(generatePrivateKey())
const { admin, yd } = deployment()
const browser = await chromium.launch({ channel: 'chrome' })
const api = await request.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } })
let funded = false

try {
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.exposeFunction('signTestWalletMessage', async (hex, address) => {
    assert.equal(address, account.address)
    return account.signMessage({ message: hexToString(hex) })
  })
  await page.addInitScript(({ address, second }) => {
    const listeners = new Map()
    let chain = '0x7a69'
    let selected = address
    window.testSwitchWallet = (next) => {
      selected = next ? second : address
      for (const notify of listeners.get('accountsChanged') ?? []) notify()
    }
    window.testSwitchChain = (next) => {
      chain = next
      for (const notify of listeners.get('chainChanged') ?? []) notify()
    }
    window.ethereum = {
      async request({ method, params }) {
        if (method === 'eth_chainId') return chain
        if (method === 'eth_getBlockByNumber') return { hash: '0x' + '00'.repeat(32) }
        if (method === 'eth_requestAccounts') localStorage.setItem('test-wallet-connected', 'true')
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
          return localStorage.getItem('test-wallet-connected') ? [selected] : []
        }
        if (method === 'personal_sign') return window.signTestWalletMessage(...params)
        throw Error('未预期的钱包请求 ' + method)
      },
      on(event, listener) {
        if (!listeners.has(event)) listeners.set(event, new Set())
        listeners.get(event).add(listener)
      },
      removeListener(event, listener) {
        listeners.get(event)?.delete(listener)
      },
    }
  }, { address: account.address, second: other.address })

  await page.goto(origin + '/wallet')
  const wallet = page.locator('section').filter({ has: page.getByRole('heading', { name: '外部钱包', exact: true }) })
  // name 为钱包页面按钮的精确可访问名称。
  const button = (name) => wallet.getByRole('button', { name, exact: true })
  assert.equal((await api.get('/api/wallet/balance')).status(), 401)
  await button('连接外部钱包').click()
  await wallet.getByText(account.address, { exact: true }).waitFor()
  await page.evaluate(() => window.testSwitchChain('0x1'))
  await wallet.getByText('请在钱包中切换到本地网络 31337。').waitFor()
  assert(await button('签名登录').isDisabled())
  await page.evaluate(() => window.testSwitchChain('0x7a69'))
  await button('签名登录').click()
  await wallet.getByText('钱包已签名登录').waitFor()
  await wallet.getByText('0 YD', { exact: true }).waitFor()
  assert.equal((await (await page.request.get(origin + '/api/state')).json()).state.me, 'mint')
  await page.reload()
  await wallet.getByText('钱包已签名登录').waitFor()

  await write(admin, yd, 'transfer', [account.address, 23])
  funded = true
  await wallet.getByText('23 YD', { exact: true }).waitFor()
  const balance = await (await page.request.get(origin + '/api/wallet/balance?address=' + admin)).json()
  assert.deepEqual([balance.address, balance.balance], [account.address, '23'])
  assert.equal(await query(yd, 'balanceOf', account.address), 23n)
  await wallet.getByLabel('外部收款地址').fill(other.address)
  await wallet.getByLabel('转账数量（YD）').fill('7')
  await button('在钱包中确认转账').click()
  await wallet.getByText('钱包连接的节点与平台本地链不一致。').waitFor()
  assert.equal(await query(yd, 'balanceOf', account.address), 23n)
  await page.evaluate(() => window.testSwitchWallet(true))
  await wallet.getByText(other.address, { exact: true }).waitFor()
  await wallet.getByText('23 YD', { exact: true }).waitFor({ state: 'hidden' })
  await button('退出钱包登录').click()
  await button('退出钱包登录').waitFor({ state: 'hidden' })
  assert.equal((await page.request.get(origin + '/api/wallet/balance')).status(), 401)
  assert.deepEqual(errors, [])

  const loginAddress = { address: account.address, chainId: foundry.id }
  assert.equal((await api.post('/api/wallet/challenge', {
    data: loginAddress,
    headers: { Origin: 'http://localhost:1' },
  })).status(), 403)
  const challenge = await api.post('/api/wallet/challenge', { data: loginAddress })
  assert(challenge.ok(), await challenge.text())
  const { message } = await challenge.json()
  const { cookies } = await api.storageState()
  const nonceCookie = cookies.find((cookie) => cookie.name === 'yd_wallet_challenge')
  assert(nonceCookie?.httpOnly)
  const headers = { Cookie: nonceCookie.name + '=' + nonceCookie.value }
  const forged = await other.signMessage({ message })
  assert.equal((await api.post('/api/wallet/login', { data: { signature: forged }, headers })).status(), 401)
  const signature = await account.signMessage({ message })
  const attempts = await Promise.all(
    [1, 2].map(() => api.post('/api/wallet/login', { data: { signature }, headers })),
  )
  assert.deepEqual(attempts.map((response) => response.status()).sort(), [200, 401])
  console.log('PASS 外部钱包连接、错误网络拦截、签名登录、刷新会话、账户切换及退出')
  console.log('PASS 错误来源、错误签名和重放拦截；外部登录未修改演示身份')
  console.log('PASS 独立 Anvil 链上转入 23 YD 后浏览器自动同步，查询地址以会话为准，区块 ' + balance.block)
} finally {
  try {
    if (funded) {
      await client.request({ method: 'anvil_setBalance', params: [account.address, '0xDE0B6B3A7640000'] })
      const walletClient = createWalletClient({ account, chain: foundry, transport: http(anvilRpcUrl) })
      const tx = await walletClient.writeContract({
        address: yd.address, abi: yd.abi, functionName: 'transfer', args: [admin, 23n],
      })
      assert.equal((await client.waitForTransactionReceipt({ hash: tx })).status, 'success')
    }
  } finally {
    await api.dispose()
    await browser.close()
  }
}
