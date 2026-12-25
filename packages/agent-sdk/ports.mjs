// 保留公开契约中的逻辑端口，测试流量只去本机的独立端口段。
/** 将公开契约中的逻辑端口 port 映射为当前进程使用的本机端口。 */
export function servicePort(port) {
  if (![4711, 4712, 4713, 4714, 4715, 4717].includes(port)) throw Error('未注册的服务端口')
  return process.env.YD_TEST_BUILD === 'yes' ? port + 10000 : port
}
