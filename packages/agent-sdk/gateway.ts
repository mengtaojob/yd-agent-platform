import { dramaRequest } from './drama'
import { servicePort } from './ports.mjs'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { check } from '../domain/core'
import type { Row } from '../domain/model'
const key = () => process.env.YD_SECRET || ''
export const signed = (x: Row) => createHmac('sha256', key()).update(JSON.stringify(x)).digest('hex')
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
export const sleep = (n: number) => new Promise((r) => setTimeout(r, n))
export async function call(port: number, path: string, b: Row, timeout = 5000) {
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
export function correlate(request: Row, result: Row) {
  check(
    ['traceId', 'taskId', 'slotId', 'agentId', 'version', 'attempt'].every(
      (k) => result?.[k] === request[k],
    ),
    '关联 ID 不匹配',
  )
}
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
