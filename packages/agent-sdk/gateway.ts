import { invokeRemote, remotePort } from './remote'
import { dramaRequest } from './drama'
import { servicePort } from './ports.mjs'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { check } from '../domain/core'
import type { Row } from '../domain/model'
// 演示 Agent 和平台共用的回调签名密钥。
const key = () => process.env.YD_SECRET || ''
/** 为消息对象 x 生成签名，供 Agent 执行请求、状态查询与回调携带。 */
export const signed = (x: Row) => createHmac('sha256', key()).update(JSON.stringify(x)).digest('hex')
/** 校验消息 x 的时间和签名 sig，供 Agent 服务及 /api/callback 调用。 */
export function verify(x: Row, sig: string) {
  check(
    key().length >= 20 &&
      typeof sig === 'string' &&
      /^[0-9a-f]{64}$/.test(sig) &&
      Math.abs(Date.now() - x.time) < 60000 &&
      timingSafeEqual(Buffer.from(sig), Buffer.from(signed(x))),
    '签名或时效错误',
  )
}
/** 等待 n 毫秒，供 Agent 状态轮询和演示延迟使用。 */
export const sleep = (n: number) => new Promise((r) => setTimeout(r, n))
/** 调用逻辑端口 port 的动作 path，b 为作业载荷，timeout 为执行与轮询共用的毫秒超时。 */
export async function call(port: number, path: string, b: Row, timeout = 5000, token?: string) {
  if (port === remotePort) {
    check(token, '缺少授权 Token')
    return invokeRemote(path, token, b, timeout)
  }
  if (port === 4717 && path === 'run') {
    const out = await dramaRequest('run', { ...b, purpose: 'probe' })
    correlate(b, out)
    validate(out, b.input.prompt)
    return out
  }
  check(
    [4711, 4712, 4713, 4714, 4715].includes(port) &&
      ['run', 'broken', 'irrelevant', 'empty'].includes(path),
    '拒绝未知服务',
  )
  const url = 'http://127.0.0.1:' + servicePort(port),
    body = { ...b, time: Date.now() }
  const signal = AbortSignal.timeout(timeout)
  let res = await fetch(url + '/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yd': signed(body) },
    redirect: 'error',
    body: JSON.stringify(body),
    signal,
  })
  check(res.ok, '服务拒绝请求')
  let out = await res.json()
  while (out.status === 'accepted') {
    await sleep(180)
    res = await fetch(url + '/status/' + encodeURIComponent(b.traceId), {
      signal,
      redirect: 'error',
      headers: { 'x-yd': signed({ traceId: b.traceId }) },
    })
    out = await res.json()
  }
  correlate(b, out)
  return out
}
/** 比对请求 request 和响应 result 的作业身份、版本及尝试次数。 */
export function correlate(request: Row, result: Row) {
  check(
    ['traceId', 'taskId', 'slotId', 'agentId', 'version', 'attempt'].every(
      (k) => result?.[k] === request[k],
    ),
    '关联 ID 不匹配',
  )
}
/** 检查响应 out 已交付、产物格式可用，并与原始输入 prompt 对应。 */
export function validate(out: Row, prompt: string) {
  check(out.status === 'completed' && out.output, '无结果')
  check(out.output.echo === prompt, '输出与输入无关')
  if (out.output.type === 'image')
    check(/^\/artifacts\/(poly|dali|imi)\.png$/.test(out.output.url), '缺少 output.url，请修复输出结构')
  else
    check(
      typeof out.output.text === 'string' && out.output.text.includes(prompt.slice(0, 6)),
      '输出内容无关',
    )
}
