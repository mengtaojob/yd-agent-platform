// npm test 的离线验收入口，使用隔离数据库和端口执行单测与浏览器回归。
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { openSync, mkdirSync, readFileSync } from 'node:fs'
mkdirSync('.local', { recursive: true })
Object.assign(process.env, {
  PORT: '3100',
  YD_DB: 'test-' + randomUUID(),
  YD_ISOLATED: 'yes',
  YD_MODE: 'SIM',
  YD_AUTH_MODE: 'demo',
  YD_DELAY: '250',
  NEXT_TELEMETRY_DISABLED: '1',
})
/** 同步执行 Node 参数 args，遇到非零退出码立即终止全套测试。 */
function run(...args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' })
  if (result.status !== 0) throw Error('测试失败 ' + args.join(' '))
}
// file 为 scripts 下的 TypeScript 文件名，不含扩展名。
const ts = (file) => run('--import', 'tsx', 'scripts/' + file + '.ts')
run('--import', 'tsx', 'scripts/remote-agent.mjs')
ts('cursor')
ts('social')
ts('flow')
ts('seed')
ts('fair')
ts('review')
ts('callback')
ts('incentives')
ts('deadline')
ts('recovery')
const fd = openSync('.local/suite-server.log', 'w')
// 启动测试站点并把标准输出和错误写入套件日志。
const start = () => spawn(process.execPath, ['scripts/start.mjs'], { stdio: ['ignore', fd, fd] })
let app = start()
/** 关闭测试站点并等待退出，以便复用端口重新启动。 */
async function stop() {
  if (app.exitCode !== null || app.signalCode !== null) return
  const done = once(app, 'exit')
  app.kill('SIGTERM')
  await done
}
// 长时间同步运行子测试后旧连接可能已由服务器关闭。各检查点独立取样并消费响应。
async function read() {
  const r = await fetch('http://127.0.0.1:3100/api/state', {
    headers: { connection: 'close' },
    signal: AbortSignal.timeout(3000),
  })
  assert(r.ok)
  return (await r.json()).state
}
/** 等待测试站点的状态接口就绪。 */
async function ready() {
  for (let i = 0; i < 50; i++) {
    assert.equal(app.exitCode, null, '测试服务启动失败，请确认演示服务已停止')
    await sleep(200)
    if (await read().catch(() => null)) {
      await sleep(1000)
      assert.equal(app.exitCode, null)
      return
    }
  }
  throw Error('测试服务启动超时')
}
try {
  await ready()
  run('scripts/api-smoke.mjs')
  ts('integration')
  ts('boundaries')
  run('scripts/privacy.mjs')
  run('scripts/browser.mjs')
  run('scripts/dispute.mjs')
  run('scripts/routes.mjs')
  const before = await read()
  assert(before.ledger.length && before.tasks.some((t) => t.receipt && !t.hist))
  await stop()
  app = start()
  await ready()
  const after = await read()
  assert.deepEqual(after.ledger, before.ledger)
  assert.deepEqual(after.tasks, before.tasks)
  assert.doesNotMatch(
    readFileSync('.local/suite-server.log', 'utf8'),
    /database is locked|Worker 退出|ERR_SQLITE|uncaughtException/,
  )
  console.log('PASS 冷启动无锁冲突，整组服务重启后任务、事件与流水一致')
} finally {
  await stop()
}
run('--import', 'tsx', 'scripts/platform-escrow-receipt.mjs')
run('scripts/platform-wallet.mjs')
console.log('全部离线套件通过')
