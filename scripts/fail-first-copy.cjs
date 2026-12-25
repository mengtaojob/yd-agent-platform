// 文案委托重试验收用的故障注入脚本。
// 仅在独立 Anvil 的 Next 服务启动时用 node -r 加载，每次启动只中断一次模型请求。
if (process.env.YD_ISOLATED !== 'yes' || process.env.YD_SEPOLIA_REHEARSAL !== 'yes')
  throw Error('仅允许独立演练')
const original = global.fetch
let first = true
global.fetch = async (input, opts) => {
  if (first && String(input) === 'http://127.0.0.1:11434/api/chat') {
    first = false
    throw Error('演练首次模型请求失败')
  }
  return original(input, opts)
}
