export const walletMode = process.env.YD_AUTH_MODE === 'wallet'

export function platformOrigin() {
  const url = new URL(process.env.YD_APP_ORIGIN || 'http://127.0.0.1:' + (process.env.PORT || '3000'))
  const loopback = ['127.0.0.1', 'localhost'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash
  ) {
    throw Error('YD_APP_ORIGIN 必须是 HTTPS 站点来源，本机开发可用 HTTP。')
  }
  return url
}

export function platformChain() {
  const chainId = Number(process.env.YD_AUTH_CHAIN_ID || '11155111')
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw Error('YD_AUTH_CHAIN_ID 无效。')
  return chainId
}
