// 演示 API 测试共用的轻量 HTTP 客户端。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Row, State } from '../packages/domain/model'
// 测试服务端口，默认 3100。
export const port = process.env.PORT || '3100'
/** 为调用方建立独立的 Cookie 会话，返回请求和状态等待方法。 */
export function client() {
  let cookie = ''
  /** op 为动作名，d 为可选请求体，expected 为期望状态码，key 为用于重试验证的幂等键。 */
  async function api(op = 'state', d?: Row, expected = 200, key: string = randomUUID()) {
    const res = await fetch('http://127.0.0.1:' + port + '/api/' + op, {
      method: d ? 'POST' : 'GET',
      headers: { cookie, 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(d),
    })
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
    const x = await res.json()
    assert.equal(res.status, expected, op + ' ' + x.message)
    return x as { state: State } & Row
  }
  /** 轮询状态直至 test 返回真值，ms 为最大等待毫秒数。 */
  async function until(test: (s: State) => any, ms = 30000) {
    const start = Date.now()
    while (Date.now() - start < ms) {
      const { state } = await api()
      if (test(state)) return state
      await new Promise((res) => setTimeout(res, 130))
    }
    throw Error('等待超时 ' + test)
  }
  return { api, until }
}
