import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Row, State } from '../packages/domain/model'
export const port = process.env.PORT || '3100'
export function client() {
  let cookie = ''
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
