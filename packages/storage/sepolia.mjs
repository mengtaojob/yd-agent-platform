/** 读取 Sepolia RPC、钱包数据库目录和部署清单，按真实网络或本机演练选择路径。 */
export function sepoliaConfig() {
  const rehearsal = process.env.YD_SEPOLIA_REHEARSAL === 'yes'
  const rpcUrl = process.env.YD_SEPOLIA_RPC_URL || 'https://sepolia.drpc.org'
  const parsed = new URL(rpcUrl)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  if (rehearsal ? !loopback || parsed.protocol !== 'http:' : loopback || parsed.protocol !== 'https:') {
    throw Error('Sepolia 使用远程 HTTPS RPC，只有演练模式可以使用独立本机 RPC')
  }
  const directory = rehearsal ? '.local/sepolia-rehearsal' : '.local/sepolia'
  return { rehearsal, rpcUrl, directory, deploymentFile: directory + '/deployment.json' }
}
