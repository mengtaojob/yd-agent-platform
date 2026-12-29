// 隔离进程内把测试域名接到临时 TLS 服务，生产网关没有本机绕过开关。
import assert from 'node:assert/strict'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { agentForm, taskForm, base, U } from '../packages/domain/model.ts'

Object.assign(process.env, {
  YD_AUTH_MODE: 'demo',
  YD_MODE: 'SIM',
  YD_DB: 'remote-' + randomUUID(),
  YD_AGENT_KEY: randomBytes(32).toString('hex'),
})
const dir = mkdtempSync(tmpdir() + '/yd-agent-')
const endpoint = 'https://agent.example.com/run'
const secret = 'test.' + randomUUID() + '.signature'
let expected = secret
const requests = []
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=agent.example.com',
    '-keyout',
    dir + '/key',
    '-out',
    dir + '/cert',
  ],
  { stdio: 'ignore' },
)
const cert = readFileSync(dir + '/cert')
const server = https.createServer({ cert, key: readFileSync(dir + '/key') }, async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  assert.equal(req.headers.authorization, 'Bearer ' + expected)
  assert(!raw.includes(secret))
  const body = raw ? JSON.parse(raw) : {}
  requests.push(body)
  const send = (code, data) => res.writeHead(code).end(JSON.stringify(data))
  const traceId = body.traceId || new URL(req.url, endpoint).searchParams.get('traceId')
  if (req.url === '/redirect') return res.writeHead(302, { location: endpoint }).end()
  if (req.url === '/reject') return send(401, { message: secret })
  if (req.url === '/echo') return send(200, { status: 'completed', output: { text: secret } })
  if (req.url === '/wrong')
    return send(200, { status: 'completed', traceId: 'other', output: { text: 'bad' } })
  if (body.async) return send(202, { status: 'accepted', traceId })
  send(200, {
    status: 'completed',
    traceId,
    output: raw ? { text: '真实返回' } : { url: 'https://images.example.com/result.png' },
  })
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const original = https.request
https.request = (url, opts, cb) => {
  assert.equal(url.hostname, 'agent.example.com')
  assert.equal(opts.rejectUnauthorized, true)
  return original(
    url,
    {
      ...opts,
      ca: cert,
      port: server.address().port,
      lookup: (_, __, done) => done(null, '127.0.0.1', 4),
    },
    cb,
  )
}
syncBuiltinESMExports()
try {
  const { default: handler } = await import('../pages/api/[op].ts')
  const { publicAddress, remoteURL } = await import('../packages/agent-sdk/remote.ts')
  const { claim, perform } = await import('../apps/worker/engine.ts')
  const { db, one } = await import('../packages/storage/db.ts')
  const { sessionName } = await import('../packages/storage/session-name.ts')
  for (const ip of [
    '127.0.0.1',
    '169.254.169.254',
    '10.0.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '::1',
    '168.63.129.16',
  ])
    assert(!publicAddress(ip))
  assert(publicAddress('8.8.8.8'))
  for (const url of [
    'http://agent.example.com',
    'https://127.1',
    'https://[::1]',
    'https://u:p@agent.example.com',
    endpoint + '?token=secret',
  ])
    assert.throws(() => remoteURL(url))
  const cookies = {}
  async function api(op, body, status = 200) {
    let code = 200,
      response
    await handler(
      {
        query: { op },
        cookies,
        body,
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
      },
      {
        setHeader(k, v) {
          if (k === 'Set-Cookie')
            cookies[sessionName('localhost:3000', 'yd')] = v.split(';')[0].split('=')[1]
        },
        status(n) {
          code = n
          return this
        },
        json(v) {
          response = v
        },
      },
    )
    assert(!JSON.stringify(response).includes(secret))
    assert.equal(code, status, response.message)
    return response
  }
  await api('scene', { scene: '从发布开始' })
  await api('switch', { who: 'clay' })
  const payload = {
    ...agentForm,
    tags: 'external',
    endpoint,
    price: 0,
    publish: true,
    accessToken: secret,
  }
  await api('register', { ...payload, accessToken: '' }, 409)
  await api('probe', { ...payload, accessToken: 'bad\r\nvalue' }, 409)
  for (const path of ['redirect', 'reject', 'echo', 'wrong'])
    await api(
      'probe',
      { ...payload, endpoint: new URL(path, endpoint).href },
      path === 'reject' ? 403 : 409,
    )
  assert.match((await api('probe', { ...payload, mode: '异步' })).sample, /result.png/)
  const { id } = await api('register', payload)
  const edit = { ...payload, id, accessToken: '' }
  for (let i = 1; i <= 3; i++) {
    await perform(claim('test'))
    assert.equal(requests.at(-1).round, i)
  }
  assert(!one('SELECT body FROM scenes WHERE scene=?', '从发布开始').body.includes(secret))
  assert(
    !Buffer.from(one('SELECT cipher FROM agent_credentials WHERE agent=?', id).cipher).includes(secret),
  )
  await api('probe', edit)
  await api('register', { ...edit, endpoint: endpoint + '2' }, 409)
  await api('switch', { who: 'mint' })
  await api('probe', edit, 409)
  await api('hire', { id, price: 0 })
  await api('use', { id, q: '测试调用' })
  await perform(claim('test'))
  assert.equal(requests.at(-1).input.prompt, '测试调用')
  const { state } = await api('switch', { who: 'mint' })
  assert.equal(state.hires.find((h) => h.id === id).result, '真实返回')
  const brief = {
    ...taskForm(base),
    tags: ['external'],
    seats: 1,
    amount: 50 * U,
    deadline: base + 74 * 36e5,
    fault: '正常',
  }
  const task = await api('save', brief)
  await api('authorize', { id: task.id })
  await api('lock', { id: task.id })
  await perform(claim('test'))
  await perform(claim('test'))
  assert.equal(requests.at(-1).input.description, brief.desc)
  assert.equal(requests.at(-1).input.spec, brief.spec)
  const review = await api('switch', { who: 'mint' })
  assert.equal(review.state.tasks.find((t) => t.id === task.id).status, '待验收')
  await api('switch', { who: 'clay' })
  expected = randomUUID()
  await api('register', { ...edit, accessToken: expected, draft: true })
  await api('probe', edit)
  await api('register', { ...edit, endpoint: agentForm.endpoint, draft: true })
  assert(!one('SELECT 1 FROM agent_credentials WHERE agent=?', id))
  db.close()
  console.log('PASS 第三方 TLS、授权、错误隔离、异步轮询、评测、雇佣、悬赏交稿、换密和本机切换')
} finally {
  https.request = original
  syncBuiltinESMExports()
  server.close()
  rmSync(dir, { recursive: true, force: true })
}
