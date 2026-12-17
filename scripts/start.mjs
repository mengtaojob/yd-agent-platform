import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
const port = Number(process.env.PORT || 3000)
fs.mkdirSync('.local', { recursive: true })
Object.assign(process.env, {
  YD_SECRET: randomBytes(32).toString('hex'),
  YD_CALLBACK_PORT: String(port),
  NEXT_TELEMETRY_DISABLED: '1',
})
let procs = [],
  stopping = false
function start(...args) {
  const cp = spawn(process.execPath, args, { stdio: 'inherit' })
  procs.push(cp)
  cp.on('exit', (code) => {
    if (!stopping) stop(code || 1)
  })
}
function stop(code = 0) {
  stopping = true
  procs.forEach((c) => {
    c.kill('SIGTERM')
  })
  process.exitCode = code
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop())
const services = process.argv.includes('--services')
for (const p of [4711, 4712, 4713, 4714, 4715, ...(services ? [] : [port])])
  await new Promise((ok, no) => {
    const srv = net
      .createServer()
      .once('error', no)
      .listen(p, '127.0.0.1', () => srv.close(ok))
  })
for (let i = 4711; i <= 4715; i++) start('--import', 'tsx', 'apps/demo-agents/service.ts', String(i))
if (!services) {
  if (process.env.YD_MODE === 'EVM') start('--import', 'tsx', 'scripts/chain.mjs', 'index')
  for (let i = 1; i <= 2; i++) start('--import', 'tsx', 'apps/worker/main.ts', String(i))
  start(
    'node_modules/next/dist/bin/next',
    ...(process.argv.includes('--dev') ? ['dev', '--webpack'] : ['start']),
    '-H',
    '127.0.0.1',
    '-p',
    String(port),
  )
}
fs.writeFileSync('.local/pid-' + port, String(process.pid))
