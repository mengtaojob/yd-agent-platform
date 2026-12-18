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
  YD_DELAY: '250',
  NEXT_TELEMETRY_DISABLED: '1',
})
function run(...args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' })
  if (result.status !== 0) throw Error('测试失败 ' + args.join(' '))
}
const ts = (file) => run('--import', 'tsx', 'scripts/' + file + '.ts')
ts('fair')
ts('callback')
ts('recovery')
const fd = openSync('.local/suite-server.log', 'w')
const start = () => spawn(process.execPath, ['scripts/start.mjs'], { stdio: ['ignore', fd, fd] })
let app = start()
async function stop() {
  if (app.exitCode !== null || app.signalCode !== null) return
  const done = once(app, 'exit')
  app.kill('SIGTERM')
  await done
}
async function ready() {
  for (let i = 0; i < 50; i++) {
    assert.equal(app.exitCode, null, '测试服务启动失败，请确认演示服务已停止')
    await sleep(200)
    if (
      await fetch('http://127.0.0.1:3100/api/state')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
  }
  await sleep(1000)
  assert.equal(app.exitCode, null)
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
  const read = async () => (await (await fetch('http://127.0.0.1:3100/api/state')).json()).state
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
  console.log('全部离线套件通过')
} finally {
  await stop()
}
