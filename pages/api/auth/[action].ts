import { randomUUID } from 'node:crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { getAddress, isAddress, zeroAddress } from 'viem'
import { one, read, save, sql, tx } from '../../../packages/storage/db'
import { hashToken, platformCookie, platformRequest, platformSession, platformToken } from '../../../packages/storage/platform-auth'
import { platformChain, platformOrigin, walletMode } from '../../../packages/storage/platform-mode'
import { challengeLifetime, randomId, sessionLifetime, validWalletSignature, walletChallenge } from '../../../packages/storage/wallet-signature'
import { walletScene } from '../../../packages/domain/core'

/** 主站钱包认证，对应 useWalletLogin('auth')。req 提供动作、账户或签名，res 返回会话和 Cookie。 */
export default async function auth(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (!walletMode) return res.status(404).end()
  const { action } = req.query
  if (action === 'session' && req.method === 'GET') {
    if (!platformRequest(req)) return res.status(403).json({ message: '请求来源无效。' })
    const session = platformSession(req)
    return res.json({ address: session?.address ?? null, accountId: session?.user ?? null })
  }
  if (req.method !== 'POST' || !platformRequest(req, true) || !req.headers['content-type']?.startsWith('application/json')) {
    return res.status(403).json({ message: '请求来源或方法无效。' })
  }

  const origin = platformOrigin().origin
  const challengeId = platformToken(req, 'challenge')
  const sessionId = platformToken(req, 'session')
  // address 为签名钱包，chainId 必须匹配主站配置的登录链。
  if (action === 'challenge') {
    const { address, chainId } = req.body ?? {}
    if (typeof address !== 'string' || !isAddress(address) || getAddress(address) === zeroAddress || chainId !== platformChain()) {
      return res.status(400).json({ message: '请连接指定网络的钱包账户。' })
    }
    const id = randomId()
    const { message, now, expires } = walletChallenge(
      origin, getAddress(address), chainId, '/', 'Sign in to your YD Nexus platform account.',
    )
    tx(() => {
      sql('DELETE FROM account_challenges WHERE expires<=? OR (id=? AND origin=?)', now, challengeId, origin)
      sql(
        'INSERT INTO account_challenges(id,origin,address,message,chain_id,expires) VALUES(?,?,?,?,?,?)',
        hashToken(id), origin, getAddress(address), message, chainId, expires,
      )
    })
    res.setHeader('Set-Cookie', platformCookie('challenge', id, challengeLifetime))
    return res.json({ message })
  }

  // signature 由钱包签署 challenge 返回的原文，服务端核验后一次性消费挑战。
  if (action === 'login') {
    const challenge = one(
      'SELECT address,message FROM account_challenges WHERE id=? AND origin=? AND chain_id=? AND expires>?',
      challengeId, origin, platformChain(), Date.now(),
    )
    if (!challenge || !await validWalletSignature({ address: challenge.address, message: challenge.message }, req.body?.signature)) {
      return res.status(401).json({ message: '签名无效或已过期，请重新登录。' })
    }
    const token = randomId()
    const address = getAddress(challenge.address)
    // 首次登录同时建立平台账户、钱包映射、领域用户和会话。
    const accountId = tx(() => {
      const now = Date.now()
      if (!sql('DELETE FROM account_challenges WHERE id=? AND origin=? AND expires>?', challengeId, origin, now).changes) return
      let id = one('SELECT account_id FROM account_wallets WHERE address=?', address)?.account_id as string | undefined
      if (!id) {
        id = randomUUID()
        sql('INSERT INTO platform_accounts(id,created_at) VALUES(?,?)', id, now)
        sql('INSERT INTO account_wallets(address,account_id) VALUES(?,?)', address, id)
        const state = read(walletScene)
        state.users.push({
          id, name: address.slice(0, 6) + '…' + address.slice(-4), walletAddress: address,
          usdc: 0, yd: 0, growth: 0, alerts: true, guests: [], settled: [], flags: [],
        })
        save(state)
      }
      sql('DELETE FROM account_sessions WHERE (id=? AND origin=?) OR expires<=?', sessionId, origin, now)
      sql(
        'INSERT INTO account_sessions(id,origin,address,expires,last_seen) VALUES(?,?,?,?,?)',
        hashToken(token), origin, address, now + sessionLifetime * 1000, 0,
      )
      return id
    })
    if (!accountId) return res.status(401).json({ message: '登录请求已使用或过期。' })
    res.setHeader('Set-Cookie', [
      platformCookie('session', token, sessionLifetime),
      platformCookie('challenge', '', 0),
    ])
    return res.json({ address, accountId })
  }

  if (action === 'logout') {
    tx(() => {
      sql('DELETE FROM account_sessions WHERE id=? AND origin=?', sessionId, origin)
      sql('DELETE FROM account_challenges WHERE id=? AND origin=?', challengeId, origin)
    })
    res.setHeader('Set-Cookie', [platformCookie('session', '', 0), platformCookie('challenge', '', 0)])
    return res.json({ address: null, accountId: null })
  }

  return res.status(404).json({ message: '登录操作不存在。' })
}
