// npm 的本机进程管理入口，通过参数选择启动链、停止进程或归档重置数据。
import { readFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { anvilPort, anvilRpcUrl } from '../packages/storage/anvil.mjs'
mkdirSync('.local', { recursive: true })
const command = process.argv[2],
  port = process.env.PORT || 3000
if (command === 'chain') {
  const child = spawn(
    process.execPath,
    [
      'node_modules/@foundry-rs/anvil/bin.mjs',
      '--host',
      '127.0.0.1',
      '--port',
      String(anvilPort),
      '--chain-id',
      '31337',
      '--accounts',
      '25',
      '--state',
      '.local/anvil.json',
      '--state-interval',
      '5',
      '--silent',
    ],
    { stdio: 'inherit' },
  )
  writeFileSync('.local/pid-chain', String(child.pid))
  child.on('exit', (code) => (process.exitCode = code || 0))
  console.log('Anvil · ' + anvilRpcUrl + ' · 31337')
} else if (command === 'stop' || command === 'chain-stop') {
  const chain = command === 'chain-stop',
    pid = Number(readFileSync('.local/pid-' + (chain ? 'chain' : port)))
  const info = execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' })
  if (!info.includes(chain ? '@foundry-rs/anvil/bin.mjs' : 'scripts/start.mjs'))
    throw Error('进程已更换，未停止')
  process.kill(pid, 'SIGTERM')
} else if (command === 'reset') {
  const chain = process.argv.includes('--chain')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(
    '请先停止应用' +
      (chain ? '和 Anvil' : '') +
      '。将归档并重置本项目' +
      (chain ? '链演示' : '离线演示全部场景') +
      '，输入 RESET 确认：',
  )
  rl.close()
  if (answer === 'RESET') {
    const folder = '.local/backup-' + Date.now()
    mkdirSync(folder)
    for (const file of [
      ...(chain ? ['anvil.json', 'deployment.json'] : []),
      ...['', '-wal', '-shm'].map((x) => (chain ? 'evm' : 'sim') + '.sqlite' + x),
    ]) {
      if (existsSync('.local/' + file)) renameSync('.local/' + file, folder + '/' + file)
    }
    console.log('已归档至', folder)
  }
}
