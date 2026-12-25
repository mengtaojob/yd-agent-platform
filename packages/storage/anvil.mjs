// 本机 EVM 服务端口，由启动脚本和链上客户端共用。
export const anvilPort = Number(process.env.YD_ANVIL_PORT || 8545)
if (!Number.isInteger(anvilPort) || anvilPort < 1 || anvilPort > 65535) {
  throw Error('YD_ANVIL_PORT 必须是有效的本机端口')
}
export const anvilRpcUrl = 'http://127.0.0.1:' + anvilPort
