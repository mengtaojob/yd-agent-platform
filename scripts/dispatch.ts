// 在隔离 SQLite 中直接放入匹配作业，验证独立 Agent 的竞稿和重试。
import { tx, read, save } from '../packages/storage/db'
import { enqueue } from '../packages/domain/core'
import { sleep } from '../packages/agent-sdk/gateway'
import assert from 'node:assert/strict'
assert.equal(process.env.YD_DB, 'test')
const id = 'probe-' + Date.now()
tx(() => {
  const s = read('快照'),
    t = {
      ...s.tasks[1],
      id,
      hist: false,
      winner: null,
      slots: [],
      events: [],
      status: '匹配中',
      rule: 1,
      receipt: null,
    }
  s.tasks.push(t)
  enqueue(s, '匹配', { id })
  save(s)
})
for (let i = 0; i < 100; i++) {
  await sleep(120)
  const s = tx(() => read('快照')),
    t = s.tasks.find((x) => x.id === id)!
  if (t.status === '待验收') {
    console.log(
      t.events.map((e) => e.text),
      s.jobs.filter((x) => x.id === id).map((j) => [j.key, j.worker, j.callback]),
    )
    assert.equal(new Set(t.slots.map((x) => x.url)).size, 3)
    assert.equal(t.slots[2].try, 2)
    console.log('PASS 独立服务竞稿')
    process.exit(0)
  }
}
throw Error('超时')
