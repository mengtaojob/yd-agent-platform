// 杀掉正在处理作业的 Worker，验证剩余 Worker 在租约到期后接管。
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { sleep, verify, signed } from '../packages/agent-sdk/gateway'
import { enqueue } from '../packages/domain/core'
Object.assign(process.env, {
  YD_SECRET: randomUUID(),
  YD_DB: 'crash-' + randomUUID(),
  YD_MODE: 'SIM',
  YD_DELAY: '1100',
})
const { read, tx, save } = await import('../packages/storage/db')
// args 为脚本路径和参数，统一以 tsx 加载 TypeScript 子进程。
const launch = (...args: string[]) =>
  spawn(process.execPath, ['--import', 'tsx', ...args], { stdio: 'inherit' })
const service = launch('apps/demo-agents/service.ts', '4711')
const workers = [launch('apps/worker/main.ts', 'test1'), launch('apps/worker/main.ts', 'test2')]
// 读取快照场景的最新状态用于查询队列。
const current = () => tx(() => read('快照'))
/** 每 40 毫秒检查条件 fn，直到满足或超时。 */
async function until(fn: () => boolean) {
  for (let i = 0; i < 350; i++) {
    if (fn()) return
    await sleep(40)
  }
  throw Error('超时 ' + fn)
}
try {
  await sleep(900)
  assert(!service.exitCode)
  const packet = { time: Date.now(), traceId: 'a' }
  verify(packet, signed(packet))
  assert.throws(() => verify({ ...packet, traceId: 'b' }, signed(packet)))
  const expired = { time: Date.now() - 62000 }
  assert.throws(() => verify(expired, signed(expired)))
  tx(() => {
    const s = read('快照')
    s.agents = [{ ...s.agents[0], cap: 1 }]
    for (let i = 0; i < 2; i++) {
      const id = 'restart-' + i
      s.tasks.push({
        ...s.tasks[1],
        id,
        slots: [],
        events: [],
        seats: 1,
        hist: false,
        status: '匹配中',
        fault: '正常',
        rule: 1,
      })
      enqueue(s, '匹配', { id })
    }
    save(s)
  })
  await until(() => current().jobs.some((j) => j.type === '执行' && j.status === '执行中'))
  const active = current().jobs.find((j) => j.type === '执行')!
  await sleep(240)
  const first = workers.find((w) => active.worker.endsWith('-' + w.pid))!
  assert(first)
  const stopped = once(first, 'exit')
  first.kill('SIGKILL')
  await stopped
  const takeover = workers.find((w) => w !== first)!
  console.log('killed', first.pid, 'trace', active.trace)
  await until(() => current().jobs.find((j) => j.key === active.key)?.status === '成功')
  const s = current(),
    j = s.jobs.find((x) => x.key === active.key)!
  assert.equal(j.delivery, 2)
  assert.equal(j.try, 1)
  assert.equal(j.trace, active.trace)
  assert(j.worker.endsWith('-' + takeover.pid))
  assert.equal(s.agents[0].busy, 0)
  const [one, two] = s.tasks.slice(-2)
  assert.equal(one.slots.length + two.slots.length, 1)
  assert.equal(s.tasks.filter((x) => x.status === '等待候选').length, 1)
  assert.equal(s.tasks.flatMap((t) => t.events).filter((e) => e.text.includes('有效交稿')).length, 1)
  console.log(
    'PASS T18 T19',
    j.worker,
    '接管，投递',
    j.delivery,
    '业务',
    j.try,
    '有效交稿 1，另一单等待，容量归还',
  )
  console.log('PASS T20 错误签名与过期签名被拒绝')
} finally {
  service.kill()
  workers.forEach((w) => {
    if (!w.killed) w.kill()
  })
}
