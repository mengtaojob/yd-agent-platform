// 统一启动 Next、Worker、演示 Agent 及可选链上索引进程。
import { servicePort } from '../packages/agent-sdk/ports.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
const port = Number(process.env.PORT || 3000)
process.env.YD_AUTH_MODE ??= process.env.YD_MODE === 'EVM' ? 'demo' : 'wallet'
if (!['demo', 'wallet'].includes(process.env.YD_AUTH_MODE)) throw Error('YD_AUTH_MODE 必须为 wallet 或 demo。')
if (process.env.YD_AUTH_MODE === 'wallet' && process.env.YD_MODE === 'EVM') throw Error('本机 EVM 请使用独立演示模式。')
fs.mkdirSync('.local', { recursive: true })
Object.assign(process.env, {
  YD_SECRET: randomBytes(32).toString('hex'),
  YD_CALLBACK_PORT: String(port),
  NEXT_TELEMETRY_DISABLED: '1',
})
let procs = [],
  stopping = false
const drama = process.env.YD_DRAMA === 'yes'
/** args 为 Node 子进程的脚本和参数，负责启动、跟踪并按类型处理退出。 */
function start(...args) {
  const special = args.includes('src/yd.ts')
  const database = process.env.YD_DB || (process.env.YD_MODE === 'EVM' ? 'evm' : 'sim')
  const scope = process.env.YD_AUTH_MODE === 'wallet' ? 'platform-' + database : database
  const cp = spawn(process.execPath, args, {
    stdio: 'inherit',
    ...(special
      ? {
          cwd: resolve('../ai-drama-agent'),
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            TMPDIR: process.env.TMPDIR,
            YD_TEST_BUILD: process.env.YD_TEST_BUILD,
            YD_DRAMA_MEDIA: resolve('.local', 'drama-' + scope),
            YD_DRAMA_JOBS: resolve('.local', 'drama-jobs-' + scope),
            YD_DRAMA_KEY: createHmac('sha256', process.env.YD_SECRET).update('drama-v1').digest('hex'),
          },
        }
      : {}),
  })
  procs.push(cp)
  cp.on('exit', (code) => {
    procs = procs.filter((child) => child !== cp)
    if (stopping) return
    // 单个 Worker 退出时，另一进程可在租约到期后接管，监管程序补足进程数。
    if (args.includes('apps/worker/main.ts')) {
      console.warn('Worker 退出，一秒后重启', cp.pid)
      setTimeout(() => {
        if (!stopping) start(...args)
      }, 1000)
    } else stop(code || 1)
  })
}
/** 给已跟踪子进程发终止信号，code 为启动器最终退出码。 */
function stop(code = 0) {
  stopping = true
  procs.forEach((c) => {
    c.kill('SIGTERM')
  })
  process.exitCode = code
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop())
// --services 只启动 Agent 服务；--dev 选择 Next 开发模式。
const services = process.argv.includes('--services')
if (!services && process.env.YD_MODE === 'EVM') {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/chain.mjs', 'preflight'], {
    stdio: 'inherit',
  })
}
for (const p of [
  ...[4711, 4712, 4713, 4714, 4715, ...(drama ? [4717] : [])].map(servicePort),
  ...(services ? [] : [port]),
])
  await new Promise((ok, no) => {
    const srv = net
      .createServer()
      .once('error', no)
      .listen(p, '127.0.0.1', () => srv.close(ok))
  })
// 首次切换 WAL 需要文件锁，先让单一进程完成迁移，再启动并发消费者。
if (!services && process.env.YD_MODE !== 'EVM') {
  execFileSync(process.execPath, ['--import', 'tsx', 'packages/storage/db.ts'], { stdio: 'inherit' })
}
if (drama) start('--import', 'tsx', 'src/yd.ts')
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
