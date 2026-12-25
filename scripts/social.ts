// 验证公开交付作品须经作者授权，以及收藏隐私和定向回复。
import { initial, snapshot } from '../packages/domain/core'
import { command } from '../packages/domain/actions'
import assert from 'node:assert/strict'
const s = initial('从发布开始')
s.tasks.push({
  id: 'YD-1100',
  owner: 'mint',
  public: true,
  winner: 'copy',
  status: '已完成',
  slots: [{ id: 'copy', text: '已验收的文案', name: '墨言' }],
  title: '宣传文案',
  tags: ['text'],
  seats: 1,
  amount: 1000000,
  deadline: s.now,
  rank: [],
  events: [],
})
assert(!snapshot(s, 'low').tasks[0].slots[0].text)
const d = { work: 'YD-1100', q: '本周创作' }
assert.throws(() => command(s, 'mint', 'post', d))
assert.throws(() => command(s, 'paper', 'post', { ...d, q: '  ' }))
command(s, 'paper', 'post', d)
const post = snapshot(s, 'low').posts[0],
  id = post.id
assert.equal(post.workText, '已验收的文案')
assert.equal(post.owner, 'paper')
command(s, 'mint', 'bookmark', { id })
assert.equal(snapshot(s, 'low').posts[0].savedCount, 1)
assert.deepEqual(snapshot(s, 'low').posts[0].saved, [])
command(s, 'mint', 'comment', { id, q: '节奏很好' })
command(s, 'low', 'comment', { id, q: '同意', to: 'mint' })
assert.equal(snapshot(s, 'mint').notes[0].title, '收到回复')
console.log('PASS T06 T12 授权公开文字交付、收藏隐私与定向回复')
