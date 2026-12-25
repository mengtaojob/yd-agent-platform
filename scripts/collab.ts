// 验证 Agent 探测与评测、协作依赖错误、配音重试和最终合成。
import { client } from './client'
import { agentForm, graph } from '../packages/domain/model'
import assert from 'node:assert/strict'
const { api, until } = client()
await api()
await api('scene', { scene: '从发布开始' })
await api('switch', { who: 'clay' })
const payload = { ...agentForm, name: 'ClayBloom' + Date.now(), price: 0 }
console.log('probe', (await api('probe', payload)).sample)
const { id } = await api('register', payload)
let s = await until((s) => s.agents.find((a) => a.id === id)?.status === '评测失败')
console.log(s.agents.find((a) => a.id === id)?.rounds)
const nodes = graph()
nodes[0].deps = [4]
await api('run', { nodes, q: '短片' }, 409)
const r = await api('run', { nodes: graph(), q: '社区宣传短片', fault: true })
// 从快照 s 取出刚启动的协作运行记录。
const run = (s: any) => s.runs.find((x: any) => x.id === r.id)
await until((s) => run(s).nodes[3].status === '失败')
await api('resume', { id: r.id, i: 3 })
s = await until((s) => ['成功', '失败'].includes(run(s).nodes[4].status))
console.log(JSON.stringify(run(s), null, 2))
assert.equal(run(s).nodes[4].status, '成功')
assert.deepEqual(
  run(s).nodes.map((n: any) => n.try),
  [1, 1, 1, 2, 1],
)
assert.match(run(s).nodes[1].trace, /A2A 1.0/)
console.log('PASS WF-008')
