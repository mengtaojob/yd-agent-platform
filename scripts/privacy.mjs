// 用多个浏览器会话验证办公室访问、状态裁剪和社区可见性。
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const origin = 'http://127.0.0.1:' + (process.env.PORT || 3100),
  b = await chromium.launch({ channel: 'chrome' })
const sessions = await Promise.all(
  [0, 1, 2].map(async () => {
    const p = await b.newPage()
    p.setDefaultTimeout(7000)
    await p.goto(origin + '/me')
    await p.locator('header').waitFor()
    // op 为动作名，data 为提交载荷，code 为预期 HTTP 状态。
    const api = async (op, data, code = 200) => {
      const r = await p.request.post(origin + '/api/' + op, {
        data,
        headers: { 'idempotency-key': crypto.randomUUID() },
      })
      assert.equal(r.status(), code)
      return (await r.json()).state
    }
    // 使用本页会话读取快照，便于比较不同用户的返回数据。
    const read = async () => (await (await p.request.get(origin + '/api/state')).json()).state
    return { p, api, read }
  }),
)
const [a, c, z] = sessions
try {
  assert(process.env.YD_ISOLATED === 'yes')
  await a.api('scene', { scene: '故障演练' })
  await a.api('reset', { confirm: true })
  await c.api('scene', { scene: '故障演练' })
  await z.api('scene', { scene: '故障演练' })
  await c.api('switch', { who: 'paper' })
  await z.api('switch', { who: 'low' })
  for (const x of sessions) await x.p.goto(origin + '/office/tables/paper')
  await a.p.getByText('加入办公桌', { exact: true }).click()
  await a.p.getByPlaceholder('发送同桌消息').fill('论文摘要的研究方法如何概括？')
  await a.p.getByText('发送', { exact: true }).click()
  await c.p.getByText(/论文摘要的研究方法/).waitFor()
  assert(!(await z.p.locator('body').innerText()).includes('论文摘要'))
  assert.equal((await z.read()).rooms[0].chat.length, 0)
  await z.api('chat', { q: 'x', id: 'paper' }, 409)
  const same = await c.read()
  assert(same.rooms[0].online.includes('mint'))
  assert(same.notes[0].title.includes('收到同桌消息'))
  await c.api('mute', {})
  await a.api('chat', { q: '静音后不推送提醒', id: 'paper' })
  assert.equal((await c.read()).notes.length, same.notes.length)
  await c.api('mute', {})
  console.log('PASS T15 真实会话在线状态与静音消息提醒')
  const s = await a.api('join', { id: 'paper' })
  assert.equal(s.rooms.flatMap((r) => r.seats).filter((x) => x === 'mint').length, 1)
  await a.p.screenshot({ path: 'docs/evidence/desk.png' })
  await z.api('join', { id: 'paper' })
  await a.api('leave', {})
  assert((await z.read()).rooms[0].seats.includes('low'))
  await a.api('permit', { to: 'paper' }, 403)
  await a.api('switch', { who: 'vip' })
  await a.api('permit', { to: 'paper' })
  assert((await c.read()).visiting.includes('vip'))
  await a.api('permit', { to: 'paper' })
  assert(!(await c.read()).visiting.includes('vip'))
  console.log(
    'PASS T15 T24 三个 Chrome 上下文、同桌消息、未授权隔离、满桌候补、重复入座、访客许可及撤销',
  )
  await a.api('scene', { scene: '快照' })
  await a.api('switch', { who: 'mint' })
  await a.api('reset', { confirm: true })
  const before = await a.read()
  assert.equal(before.notes.filter((x) => !x.read).length, 3)
  assert.equal((await a.api('read', { id: '0' })).notes.filter((x) => !x.read).length, 2)
  assert.equal((await a.api('read', { all: true })).notes.filter((x) => !x.read).length, 0)
  const vote = await a.api('vote', { i: 0 })
  assert.equal(Object.keys(vote.votes).length, 1)
  const post = (await a.api('like', { id: 'cat' })).posts[0]
  assert.equal(post.base + post.likes.length, 37)
  assert.equal((await a.api('follow', { to: 'neo' })).following.length + 1284, 1285)
  await a.p.goto(origin + '/dao')
  await a.p.getByText(/总计 121 票/).waitFor()
  await a.p.goto(origin + '/creators/neo')
  await a.p.getByText(/1285 粉丝/).waitFor()
  await a.api('clock', { step: 75 * 3600000 })
  await a.p.waitForTimeout(1500)
  assert.equal((await a.read()).rule, 2)
  console.log('PASS T12 提案 121、点赞 37、粉丝 1285、未读 3→2→0，截止后规则升级')
} finally {
  await b.close()
}
