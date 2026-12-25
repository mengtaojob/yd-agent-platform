// 单测事件游标的增量裁剪与还原，覆盖身份、代次和事件缺口变化。
import { initial, event, snapshot } from '../packages/domain/core'
import { cursor, restoreEvents, trimEvents } from '../packages/domain/events'
import assert from 'node:assert/strict'
const s = initial('快照'),
  t = s.tasks[1],
  first = snapshot(s, 'mint')
const before = structuredClone(first)
const key = cursor(before, t.id)
assert(key)
event(s, t, '新事件')
const current = snapshot(s, 'mint'),
  next = structuredClone(current)
trimEvents(next, key)
assert.equal(next.tasks[1].events.length, 1)
assert(restoreEvents(next, before))
assert.deepEqual(next, current)
const missing = structuredClone(current)
trimEvents(missing, key)
missing.tasks[1].events[0].seq++
assert(!restoreEvents(missing, before))
for (const wrong of [key + 'bad', key.replace('mint', 'clay'), key.replace(s.generation, 'stale')]) {
  const copy = structuredClone(current)
  trimEvents(copy, wrong)
  assert.deepEqual(copy, current)
}
console.log('PASS T25 断点续传仅发送增量，身份切换、序号缺口、代际变更与错误追踪号回退全量')
