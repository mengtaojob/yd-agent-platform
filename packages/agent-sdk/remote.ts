import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { isIP } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import ipaddr from 'ipaddr.js'
import { check, type Row } from '../domain/model'

export { remotePort } from '../domain/model'

export function remoteURL(value: string, image = false) {
  const message = image
    ? '请返回有效的 HTTPS 图片地址'
    : '请填写公网 HTTPS 域名地址（443），接口地址不能含账号、查询参数或片段'
  check(
    typeof value === 'string' &&
      value.length <= 2048 &&
      /^https:\/\//.test(value) &&
      URL.canParse(value) &&
      !/[\\\s#]/.test(value) &&
      (image || !value.includes('?')),
    message,
  )
  const url = new URL(value)
  check(
    !url.port &&
      !url.username &&
      !url.password &&
      !isIP(url.hostname) &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) &&
      !/\.(localhost|local|internal)$/i.test(url.hostname),
    message,
  )
  return url
}

export function bearer(value: unknown) {
  check(
    typeof value === 'string' && value.length <= 8192 && /^[a-zA-Z0-9._~+/-]+=*$/.test(value),
    '请填写有效的授权 Token，不含 Bearer 前缀',
  )
  return value
}

// 只连接经过检查的公网 IPv4，保留原域名用于 TLS 验证。每次请求独立建连，不跟随重定向。
export function publicAddress(address: string) {
  return (
    ipaddr.IPv4.isValid(address) &&
    ipaddr.IPv4.parse(address).range() === 'unicast' &&
    address !== '168.63.129.16'
  )
}

async function exchange(url: URL, token: string, signal: AbortSignal, body?: string): Promise<Row> {
  return new Promise<Row>((resolve, reject) => {
    const fail = () =>
      reject(Error(signal.aborted ? '超时' : '第三方 Agent 连接失败，请检查公网地址和证书'))
    const req = request(
      url,
      {
        method: body ? 'POST' : 'GET',
        signal,
        agent: false,
        family: 4,
        rejectUnauthorized: true,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        lookup(host, _, done) {
          lookup(host, { all: true, family: 4 })
            .then((rows) => {
              if (!rows.length || !rows.every((r) => publicAddress(r.address))) throw Error('非公网地址')
              done(null, rows[0].address, 4)
            })
            .catch(() => done(Error('域名解析失败'), '', 4))
        },
      },
      (res) => {
        const status = res.statusCode
        res.on('error', fail)
        if (status !== 200 && status !== 202) {
          reject(
            Error(
              status === 401 || status === 403
                ? '第三方授权失败，请检查 Token 和权限'
                : '第三方接口返回 HTTP ' + status,
            ),
          )
          res.destroy()
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 262144) {
            reject(Error('第三方响应超过 256 KiB'))
            res.destroy()
          } else chunks.push(chunk)
        })
        res.on('end', () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString())
            if (!data || typeof data !== 'object' || JSON.stringify(data).includes(token)) throw Error()
            resolve(data)
          } catch {
            reject(Error('第三方响应无效或包含凭证'))
          }
        })
      },
    )
    req.on('error', fail)
    req.end(body)
  })
}

export async function invokeRemote(endpoint: string, token: string, b: Row, timeout = 30000) {
  const url = remoteURL(endpoint)
  const signal = AbortSignal.timeout(timeout)
  const { taskId, agentId, slotId, version, attempt, traceId, input, context } = b
  const ids = { taskId, agentId, slotId, version, attempt, traceId }
  const body = JSON.stringify({ ...ids, input, context, async: !!b.async, round: b.round })
  let out = await exchange(url, bearer(token), signal, body)
  for (;;) {
    for (const [key, value] of Object.entries(ids))
      check(!(key in out) || value === out[key], '第三方响应关联 ID 不匹配')
    if (out.status !== 'accepted') break
    check(out.traceId === traceId, '异步受理必须返回 traceId')
    await wait(800, undefined, { signal }).catch(() => {
      throw Error('超时')
    })
    url.searchParams.set('traceId', traceId)
    out = await exchange(url, token, signal)
    check(out.traceId === traceId, '轮询响应必须返回 traceId')
  }
  check(out.status === 'completed' && out.output, '第三方未返回 completed 和 output')
  const { text, url: image, type } = out.output
  if (typeof text === 'string' && text.trim() && (!type || type === 'text'))
    return { ...ids, status: 'completed', output: { type: 'text', text } }
  check(
    typeof image === 'string' && (!type || type === 'image'),
    '第三方需返回非空文本或 HTTPS 图片地址',
  )
  return { ...ids, status: 'completed', output: { type: 'image', url: remoteURL(image, true).href } }
}
