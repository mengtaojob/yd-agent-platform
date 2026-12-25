// 直接验证协作草稿、越界依赖校验和可执行节点调度。
import assert from 'node:assert/strict'
import { graph } from '../packages/domain/model'
import { initial, snapshot } from '../packages/domain/core'
import { flowAction } from '../packages/domain/workflow'
const s = initial('从发布开始'),
  nodes = graph()
// op 选择工作流动作，默认保存当前画布草稿。
const draft = (op = 'draftFlow') => flowAction(s, 'mint', op, { q: '短片一', nodes, fault: false })
for (const deps of [[-1], [99], [1, 1], [1.5]]) {
  nodes[0].deps = deps
  assert.throws(() => draft())
}
nodes[0].deps = [4]
draft()
assert.throws(() => draft('run'), /环路/)
assert.equal(snapshot(s, 'low').users[0].graph, undefined)
assert.equal(s.users[0].graphTitle, '短片一')
assert.equal(s.users[0].graphFault, false)
nodes[0].deps = []
draft('run')
assert.equal(s.jobs.length, 1)
console.log('PASS T13 草稿可留环路，越界引用被拒，校验通过后仅调度起点')
