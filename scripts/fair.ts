// 验证 fair.ts 的分布、公平排序、资格过滤和规则版本冻结。
import assert from 'node:assert/strict'
import { initial } from '../packages/domain/core'
import { dispatch, rank } from '../packages/domain/fair'
import { writeFileSync } from 'node:fs'
const s = initial('快照'),
  t = s.tasks[1]
t.seats = 1
s.agents = Array.from({ length: 10 }, (_, i) => ({ ...s.agents[0], id: 'A' + i }))
const distribution = Array(10).fill(0),
  order: string[] = []
let maxWait = 0
for (let i = 0; i < 100; i++) {
  s.now += 60000
  t.id = 'F-' + i
  t.used = []
  t.slots = []
  dispatch(s, t)
  const id = t.slots[0].id
  order.push(id)
  distribution[+id[1]]++
  s.agents.forEach((a) => {
    maxWait = Math.max(maxWait, a.miss)
    a.busy = 0
  })
}
const jain = 10000 / (10 * distribution.reduce((a, b) => a + b * b, 0))
console.log({ distribution, jain, maxWait })
assert(jain >= 0.99 && Math.max(...distribution) - Math.min(...distribution) <= 1)
writeFileSync('docs/evidence/fair.json', JSON.stringify({ distribution, jain, maxWait, order }, null, 2))
writeFileSync(
  'docs/evidence/fair.svg',
  '<svg xmlns="http://www.w3.org/2000/svg" width="540" height="190">' +
    distribution
      .map(
        (n, i) =>
          '<rect x="' +
          (i * 52 + 10) +
          '" y="' +
          (150 - n * 12) +
          '" width="36" height="' +
          n * 12 +
          '" fill="#4f46e5"/><text x="' +
          (i * 52 + 14) +
          '" y="170">A' +
          i +
          '</text><text x="' +
          (i * 52 + 14) +
          '" y="22">' +
          n +
          '</text>',
      )
      .join('') +
    '</svg>',
)
t.used = []
const [a, b, c, d, e] = s.agents
a.status = '离线'
b.busy = b.cap
c.tags = ['fun']
d.status = '评测失败'
e.miss = 20
e.last = s.now
const result = rank(s, t)
assert.equal(result[0].id, e.id)
assert.equal(result.filter((x) => x.reason).length, 4)
e.born = s.now
e.ok = e.total = 0
assert.equal(rank(s, t)[0].bonus, 10)
console.log('PASS 新手加分、防饥饿、资格过滤')
const { command } = await import('../packages/domain/actions')
const { baseline } = await import('../packages/domain/policy')
const { taskForm, U } = await import('../packages/domain/model')
const state = initial('从发布开始')
// 托管测试任务，检查派单规则按任务版本固定。
const lock = () => {
  const { id } = command(state, 'mint', 'save', {
    ...taskForm(state.now),
    tags: ['image', 'fun'],
    deadline: state.now + 3600000,
    amount: U,
  })
  command(state, 'mint', 'authorize', { id })
  command(state, 'mint', 'lock', { id })
  return state.tasks[0]
}
const old = lock()
const update = { ...baseline, wait: 0, load: 70, reason: '验证快照' }
assert.throws(() => command(state, 'mint', 'policy', update))
assert.throws(() => command(state, 'ops', 'policy', { ...update, wait: 1 }))
command(state, 'ops', 'policy', update)
assert.throws(() => command(state, 'ops', 'policy', update))
const fresh = lock()
assert.equal(rank(state, old)[0].wait, 40)
assert.equal(rank(state, fresh)[0].wait, 0)
assert.equal(fresh.policy.version, 2)
dispatch(state, old)
assert.equal(rank(state, fresh).find((r) => r.id === old.slots[0].id)?.recent, 1)
console.log('PASS T04 T18 评分参数版本、旧任务及候补快照、近窗统计和运营权限')
