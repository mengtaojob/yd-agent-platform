// 启动独立钱包账户站点，验证签名登录、会话隔离、权限和切换钱包状态。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, request } from 'playwright'
import { hexToString } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'

const port = '3101'
const origin = 'http://127.0.0.1:' + port
const name = 'wallet-test-' + randomUUID()
const alice = privateKeyToAccount(generatePrivateKey())
const bob = privateKeyToAccount(generatePrivateKey())
const operator = privateKeyToAccount(generatePrivateKey())
const service = spawn(process.execPath, ['scripts/start.mjs'], {
  env: {
    ...process.env,
    PORT: port,
    YD_DB: name,
    YD_MODE: 'SIM',
    YD_AUTH_MODE: 'wallet',
    YD_TEST_BUILD: 'yes',
    YD_DRAMA: 'no',
    YD_APP_ORIGIN: origin,
    YD_AUTH_CHAIN_ID: String(sepolia.id),
    YD_OPERATOR_WALLETS: operator.address,
  },
  stdio: 'inherit',
})
const exited = once(service, 'exit')
let browser
let api

/** 用请求上下文 client 向 path 发送 JSON data，headers 为附加请求头。 */
function post(client, path, data, headers = {}) {
  return client.post(path, { data, headers: { Origin: origin, ...headers } })
}

/** 解析成功的 HTTP 响应 response，失败时包含响应内容。 */
async function json(response) {
  assert(response.ok(), [response.status(), await response.text()].join(' '))
  return response.json()
}

/** 通过 client 的 Cookie 获取当前账户快照。 */
async function state(client) {
  return (await json(await client.get('/api/state'))).state
}

/** 用 client 发送主 API 动作 op，data 为动作载荷。 */
function act(client, op, data) {
  return post(client, '/api/' + op, data, { 'Idempotency-Key': randomUUID() })
}

/** 为测试钱包 account 创建浏览器页面并装入签名接口。 */
async function walletPage(account) {
  const page = await browser.newPage({ baseURL: origin })
  await page.exposeFunction('signPlatformMessage', (hex, address) => {
    const signer = [alice, bob].find((candidate) => candidate.address === address)
    assert(signer)
    return signer.signMessage({ message: hexToString(hex) })
  })
  await page.addInitScript(({ initial, chain }) => {
    let address = sessionStorage.getItem('test-wallet-address') || initial
    let connected = sessionStorage.getItem('test-wallet-connected') === 'yes'
    const listeners = new Map()
    window.ethereum = {
      async request({ method, params }) {
        if (method === 'eth_requestAccounts') {
          connected = true
          sessionStorage.setItem('test-wallet-connected', 'yes')
          return [address]
        }
        if (method === 'eth_accounts') return connected ? [address] : []
        if (method === 'eth_chainId') return chain
        if (method === 'personal_sign' && params[1] === address) return window.signPlatformMessage(...params)
        throw Error('Unexpected wallet request ' + method)
      },
      on(event, callback) {
        if (!listeners.has(event)) listeners.set(event, new Set())
        listeners.get(event).add(callback)
      },
      removeListener(event, callback) {
        listeners.get(event)?.delete(callback)
      },
    }
    window.switchPlatformWallet = (next) => {
      address = next
      sessionStorage.setItem('test-wallet-address', next)
      for (const callback of listeners.get('accountsChanged') || []) callback([next])
    }
  }, { initial: account.address, chain: '0x' + sepolia.id.toString(16) })
  await page.goto('/me')
  await page.getByRole('button', { name: '连接钱包', exact: true }).click()
  await page.getByRole('button', { name: '签名登录', exact: true }).click()
  await page.getByRole('heading', { name: '个人中心与成长体系' }).waitFor()
  assert.equal(await page.getByLabel('登录身份', { exact: true }).count(), 0)
  return page
}

try {
  api = await request.newContext({ baseURL: origin })
  let ready = false
  for (let attempt = 0; attempt < 100; attempt++) {
    assert.equal(service.exitCode, null)
    const response = await api.get('/api/auth/session', { timeout: 1000 }).catch(() => undefined)
    if (response?.ok()) {
      ready = true
      break
    }
    await sleep(200)
  }
  assert(ready, '钱包主站启动超时')
  assert.equal((await api.get('/api/state', { headers: { Cookie: 'yd=old-demo-session' } })).status(), 401)
  assert.equal((await post(api, '/api/auth/challenge', { address: alice.address, chainId: sepolia.id }, {
    Origin: 'http://localhost:3101',
  })).status(), 403)

  const { message } = await json(await post(api, '/api/auth/challenge', { address: operator.address, chainId: sepolia.id }))
  const bad = await bob.signMessage({ message })
  assert.equal((await post(api, '/api/auth/login', { signature: bad })).status(), 401)
  const valid = await operator.signMessage({ message })
  const { cookies } = await api.storageState()
  const challenge = cookies.find(({ name }) => name.includes('yd_platform_challenge_'))
  assert(challenge?.httpOnly)
  const headers = { Cookie: challenge.name + '=' + challenge.value }
  const logins = await Promise.all([1, 2].map(() => post(api, '/api/auth/login', { signature: valid }, headers)))
  assert.deepEqual(logins.map((response) => response.status()).sort(), [200, 401])
  assert.equal((await state(api)).operator, true)
  await json(await post(api, '/api/auth/logout', {}))
  assert.equal((await api.get('/api/state')).status(), 401)

  const expired = await json(await post(api, '/api/auth/challenge', { address: operator.address, chainId: sepolia.id }))
  const db = new DatabaseSync('.local/platform/' + name + '.sqlite')
  db.exec('PRAGMA busy_timeout=5000')
  try {
    db.prepare('UPDATE account_challenges SET expires=0 WHERE address=?').run(operator.address)
  } finally {
    db.close()
  }
  assert.equal((await post(api, '/api/auth/login', {
    signature: await operator.signMessage({ message: expired.message }),
  })).status(), 401)

  browser = await chromium.launch({ channel: 'chrome' })
  const a = await walletPage(alice)
  const b = await walletPage(bob)
  await a.reload()
  await a.getByRole('heading', { name: '个人中心与成长体系' }).waitFor()
  const aState = await state(a.request)
  const bState = await state(b.request)
  assert.notEqual(aState.me, bState.me)
  assert.equal(aState.address, alice.address)
  assert.equal(bState.address, bob.address)
  assert.equal(aState.operator, false)
  assert(!aState.users.some(({ id }) => ['mint', 'ops'].includes(id)))
  for (const op of ['switch', 'scene', 'reset', 'clock', 'connect']) {
    assert.equal((await act(a.request, op, { who: 'ops', confirm: true })).status(), 403)
  }
  assert.equal((await act(a.request, 'policy', {})).status(), 403)

  const draft = {
    title: 'A 的私有任务',
    desc: 'A draft content',
    spec: '仅 A 可见',
    skills: '文案',
    priority: '普通',
    cat: '文案',
    tags: ['copy'],
    seats: 1,
    amount: 1000000,
    deadline: aState.now + 3600000,
    fault: '正常',
    draft: true,
  }
  const savedA = await json(await act(a.request, 'save', draft))
  const savedB = await json(await act(b.request, 'save', { ...draft, title: 'B 的私有任务' }))
  assert.equal(savedA.state.tasks.find(({ id }) => id === savedA.id).owner, aState.me)
  assert.equal(savedB.state.tasks.find(({ id }) => id === savedB.id).owner, bState.me)
  assert.equal((await act(b.request, 'save', { ...draft, id: savedA.id })).status(), 409)
  assert.equal((await act(a.request, 'save', { ...draft, id: savedB.id })).status(), 409)

  const videoId = 'a'.repeat(64)
  const videoUrl = '/api/video?id=' + videoId
  // 插入已完成交付的元数据，验证真实视频接口的权限和字幕响应。
  const fixture = new DatabaseSync('.local/platform/' + name + '.sqlite')
  try {
    fixture.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
    const { body } = fixture.prepare('SELECT body FROM scenes WHERE scene=?').get(aState.scene)
    const scene = JSON.parse(body)
    scene.runs.push({
      id: 'private-run', user: aState.me, title: 'A 私有工作流',
      nodes: [{ name: '配音', input: 'A 私有字幕' }, { name: '合成', url: videoUrl }],
    })
    fixture.prepare('UPDATE scenes SET body=? WHERE scene=?').run(JSON.stringify(scene), aState.scene)
    fixture.exec('COMMIT')
  } finally {
    fixture.close()
  }
  const aliceData = await state(a.request)
  const bobData = await state(b.request)
  assert.deepEqual(aliceData.tasks.map(({ id }) => id), [savedA.id])
  assert.deepEqual(bobData.tasks.map(({ id }) => id), [savedB.id])
  assert.equal(aliceData.runs[0].id, 'private-run')
  assert.equal(bobData.runs.length, 0)
  assert.equal(bobData.users.find(({ id }) => id === aState.me).walletAddress, undefined)
  assert.match(await (await a.request.get(videoUrl + '&captions=1')).text(), /A 私有字幕/)
  assert.equal((await b.request.get(videoUrl + '&captions=1')).status(), 403)
  assert.equal((await api.get(videoUrl + '&captions=1')).status(), 401)

  const revoked = b.waitForResponse((response) => response.url().endsWith('/api/auth/logout') && response.ok())
  await b.evaluate((address) => window.switchPlatformWallet(address), alice.address)
  await b.getByRole('heading', { name: '使用钱包登录' }).waitFor()
  await revoked
  assert.equal((await b.request.get('/api/state')).status(), 401)
  await b.getByRole('button', { name: '签名登录', exact: true }).click()
  await b.getByRole('heading', { name: '个人中心与成长体系' }).waitFor()
  const switched = await state(b.request)
  assert.equal(switched.me, aState.me)
  assert.deepEqual(switched.tasks.map(({ id }) => id), [savedA.id])
  const loggedOut = b.waitForResponse((response) => response.url().endsWith('/api/auth/logout'))
  await b.getByRole('button', { name: '退出登录', exact: true }).click()
  await loggedOut
  await b.getByRole('heading', { name: '使用钱包登录' }).waitFor()
  assert.equal((await b.request.get('/api/state')).status(), 401)
  assert.equal((await state(a.request)).me, aState.me)
  console.log('PASS 钱包登录、账号复用、任务与视频隔离、权限、过期与重放、切换及退出')
} finally {
  await browser?.close()
  await api?.dispose()
  if (service.exitCode === null && service.signalCode === null) service.kill('SIGTERM')
  await exited
}
