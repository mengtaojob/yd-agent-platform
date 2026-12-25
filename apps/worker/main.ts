import { claim, perform, tick } from './engine'
// scripts/start.mjs 传入 Worker 序号，再拼接 PID 区分进程重启前后的租约。
const worker = 'W' + process.argv[2] + '-' + process.pid
// active 为当前进程正在执行的作业数，领取循环最多并行四条。
let active = 0
setInterval(() => {
  try {
    if (active < 4) {
      const j = claim(worker)
      if (j) {
        active++
        perform(j)
          .catch(console.error)
          .finally(() => active--)
      }
    }
  } catch (e) {
    console.error(e)
  }
}, 80)
// 每秒单独记录心跳并检查业务超时。
setInterval(() => {
  try {
    tick(worker)
  } catch (e) {
    console.error(e)
  }
}, 1000)
console.log('Worker', worker)
