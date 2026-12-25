// 主 API 冒烟测试，覆盖会话、幂等请求及陈旧页面上下文。
import assert from 'node:assert/strict'
assert.equal(process.env.YD_ISOLATED, 'yes')
let base = 'http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/',
  cookie = ''
/** op 为 API 动作，data 为请求体，key 为幂等键，status 为预期状态码，context 为身份与场景代次。 */
async function request(op, data, key = crypto.randomUUID(), status = 200, context = '') {
  const res = await fetch(base + op, {
    method: data ? 'POST' : 'GET',
    headers: {
      cookie,
      'x-yd-context': context,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify(data),
  })
  cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
  const x = await res.json()
  assert.equal(res.status, status, x.message)
  return x.state
}
let s = await request('state')
assert.equal(s.me, 'mint')
s = await request('scene', { scene: '故障演练' })
const key = crypto.randomUUID(),
  name = '验证' + Date.now()
await request('profile', { name, alerts: true }, key)
await request('profile', { name, alerts: true }, key)
await request('profile', { name: '不同', alerts: true }, key, 409)
assert.equal((await request('state')).users[0].name, name)
await request('compensate', { userId: 'ops', reason: '伪造' }, undefined, 403)
await request('chat', { id: 'paper', q: '未入座' }, undefined, 409)
assert.equal((await request('state')).rooms[0].chat.length, 0)
await request('profile', { name: s.users[0].name, alerts: s.users[0].alerts })
console.log('PASS 会话读写、同键重试/冲突、拒绝伪造运营和未入座发言')

const context = s.me + '/' + s.generation
await request('switch', { who: 'low' })
await request('profile', { name: '过期写入' }, undefined, 409, context)
await request('switch', { who: 'mint' })
await request('reset', { confirm: true })
await request('profile', { name: '过期写入' }, undefined, 409, context)
console.log('PASS T24 拒绝切换用户后和场景重置前的过期页面提交')
