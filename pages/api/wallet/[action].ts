import { sessionName } from '../../../packages/storage/session-name'
import { readFileSync } from 'node:fs'
import type { NextApiRequest, NextApiResponse } from 'next'
import { createPublicClient, getAddress, http, isAddress, parseAbi, type Address } from 'viem'
import { foundry, sepolia } from 'viem/chains'
import { anvilRpcUrl } from '../../../packages/storage/anvil.mjs'
import { sepoliaConfig } from '../../../packages/storage/sepolia.mjs'
import { sepoliaWalletStore } from '../../../packages/storage/sepolia-wallet'

import { challengeLifetime, randomId, sessionLifetime, validWalletSignature, walletChallenge } from '../../../packages/storage/wallet-signature'
/** 生成外部钱包 Cookie，name 为名称，value 为令牌，maxAge 为有效秒数。 */
const cookie = (name: string, value: string, maxAge: number) =>
  name + '=' + value + '; Path=/api/wallet; HttpOnly; SameSite=Strict; Max-Age=' + maxAge
const sepoliaWallet = process.env.YD_WALLET_NETWORK === 'sepolia' ? sepoliaConfig() : undefined
const network = sepoliaWallet ? sepolia : foundry
const rpc = createPublicClient({
  chain: network,
  transport: http(sepoliaWallet?.rpcUrl ?? anvilRpcUrl, { retryCount: 0, timeout: 6000 }),
  cacheTime: 0,
})
const ydAbi = parseAbi(['function balanceOf(address owner) view returns (uint256)'])

/** ExternalWallet 的接口。req 包含会话、链或签名参数，res 返回认证结果或链上余额快照。 */
export default async function wallet(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  const host = req.headers.host ?? ''
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host) || (!sepoliaWallet && process.env.YD_MODE !== 'EVM')) {
    return res.status(404).json({ message: '外部钱包需要本机 EVM 或 Sepolia 钱包模式。' })
  }
  const { one, sql, tx } = sepoliaWallet ? sepoliaWalletStore() : await import('../../../packages/storage/db')
  const origin = 'http://' + host
  const { action } = req.query
  const sessionId = req.cookies[sessionName(host, 'yd_wallet')] ?? ''
  const challengeId = req.cookies[sessionName(host, 'yd_wallet_challenge')] ?? ''
  if ((action === 'session' || action === 'balance') && req.method === 'GET') {
    const session = one(
      'SELECT address,expires FROM wallet_sessions WHERE id=? AND origin=? AND expires>?',
      sessionId, origin, Date.now(),
    )
    if (action === 'session') return res.json({ address: session?.address ?? null })
    if (!session) return res.status(401).json({ message: '请先完成钱包签名登录。' })
    try {
      const deployment = JSON.parse(readFileSync(sepoliaWallet?.deploymentFile ?? '.local/deployment.json', 'utf8'))
      const token = sepoliaWallet ? deployment.yd : deployment.yd?.address
      if ((sepoliaWallet && (!deployment.ready || deployment.chainId !== network.id)) ||
        typeof token !== 'string' || !isAddress(token) || await rpc.getChainId() !== network.id) {
        return res.status(503).json({ message: '测试链或 YD 合约配置不匹配。' })
      }
      const block = await rpc.getBlock()
      // 公开 Sepolia 取安全区块哈希，供客户端核对钱包与平台节点。
      const networkBlock = sepoliaWallet && !sepoliaWallet.rehearsal ? await rpc.getBlock({ blockTag: 'safe' }) : block
      const balance = await rpc.readContract({
        address: token,
        abi: ydAbi,
        functionName: 'balanceOf',
        args: [session.address as Address],
        blockNumber: block.number,
      })
      return res.json({
        address: session.address,
        balance: balance.toString(),
        token,
        copyAuthor: sepoliaWallet && isAddress(process.env.YD_COPY_AUTHOR ?? "") ? getAddress(process.env.YD_COPY_AUTHOR!) : undefined,
        ...(sepoliaWallet && deployment.taskEscrow && isAddress(deployment.taskEscrow) && isAddress(deployment.usd)
          ? { escrow: deployment.taskEscrow, usd: deployment.usd }
          : {}),
        block: block.number.toString(),
        networkBlock: networkBlock.number.toString(),
        blockHash: networkBlock.hash,
      })
    } catch {
      return res.status(503).json({ message: '暂时无法读取链上 YD 余额。' })
    }
  }
  if (
    req.method !== 'POST' ||
    req.headers.origin !== origin ||
    !req.headers['content-type']?.startsWith('application/json')
  ) {
    return res.status(403).json({ message: '请求来源或方法无效。' })
  }
  // address 和 chainId 表示当前钱包账户及网络；copyOnly 用于选择签名 URI。
  if (action === 'challenge') {
    const { address, chainId } = req.body ?? {}
    if (typeof address !== 'string' || !isAddress(address) || chainId !== network.id) {
      return res.status(400).json({ message: '请先连接指定测试网的钱包账户。' })
    }
    const id = randomId()
    const { message, now, expires } = walletChallenge(
      origin, getAddress(address), chainId,
      sepoliaWallet ? (req.body.copyOnly === true ? '/tasks?agent=copy' : '/sepolia-wallet') : '/wallet',
      'Sign in to YD Nexus with this wallet.',
    )
    tx(() => {
      sql('DELETE FROM wallet_challenges WHERE expires<=? OR (id=? AND origin=?)', now, challengeId, origin)
      sql('INSERT INTO wallet_challenges VALUES(?,?,?,?,?)', id, origin, getAddress(address), message, expires)
    })
    res.setHeader('Set-Cookie', cookie(sessionName(host, 'yd_wallet_challenge'), id, challengeLifetime))
    return res.json({ message })
  }
  // 用 req.body.signature 核验先前保存的签名挑战。
  if (action === 'login') {
    const signature = req.body?.signature
    const challenge = one(
      'SELECT address,message FROM wallet_challenges WHERE id=? AND origin=? AND expires>?',
      challengeId, origin, Date.now(),
    )
    if (
      !challenge ||
      !await validWalletSignature({ address: challenge.address as Address, message: challenge.message }, signature)
    ) {
      return res.status(401).json({ message: '签名无效或请求已过期，请重新发起登录。' })
    }
    const id = randomId()
    const now = Date.now()
    const loggedIn = tx(() => {
      const used = sql('DELETE FROM wallet_challenges WHERE id=? AND origin=? AND expires>?', challengeId, origin, now)
      if (!used.changes) return false
      sql('DELETE FROM wallet_sessions WHERE expires<=? OR (id=? AND origin=?)', now, sessionId, origin)
      sql('INSERT INTO wallet_sessions VALUES(?,?,?,?)', id, origin, challenge.address, now + sessionLifetime * 1000)
      return true
    })
    if (!loggedIn) return res.status(401).json({ message: '登录请求已使用或过期。' })
    res.setHeader('Set-Cookie', [
      cookie(sessionName(host, 'yd_wallet'), id, sessionLifetime),
      cookie(sessionName(host, 'yd_wallet_challenge'), '', 0),
    ])
    return res.json({ address: challenge.address })
  }
  if (action === 'logout') {
    tx(() => {
      sql('DELETE FROM wallet_sessions WHERE id=? AND origin=?', sessionId, origin)
      sql('DELETE FROM wallet_challenges WHERE id=? AND origin=?', challengeId, origin)
    })
    res.setHeader('Set-Cookie', [cookie(sessionName(host, 'yd_wallet'), '', 0), cookie(sessionName(host, 'yd_wallet_challenge'), '', 0)])
    return res.json({ address: null })
  }
  return res.status(404).json({ message: '钱包操作不存在。' })
}
