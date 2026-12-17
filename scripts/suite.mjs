import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { openSync, mkdirSync } from 'node:fs'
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
ts('recovery')
const fd = openSync('.local/suite-server.log', 'w')
const app = spawn(process.execPath, ['scripts/start.mjs'], { stdio: ['ignore', fd, fd] })
try {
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
  run('scripts/api-smoke.mjs')
  ts('integration')
  ts('boundaries')
  run('scripts/privacy.mjs')
  run('scripts/browser.mjs')
  run('scripts/dispute.mjs')
  run('scripts/routes.mjs')
  console.log('全部离线套件通过')
} finally {
  if (app.exitCode === null) {
    const done = once(app, 'exit')
    app.kill('SIGTERM')
    await done
  }
}
