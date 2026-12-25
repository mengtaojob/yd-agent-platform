// 浏览器 Cookie 不区分端口。测试网预览与既有本地站点分别保存登录状态。
/** host 取自请求的 Host 头，name 是 Cookie 基础名；Sepolia 预览按端口加后缀。 */
export function sessionName(host: string | undefined, name: string) {
  const port = host?.match(/:(\d+)$/)?.[1]
  return process.env.YD_WALLET_NETWORK === 'sepolia' && port ? name + '_sepolia_' + port : name
}
