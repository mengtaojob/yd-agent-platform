import { randomBytes } from 'node:crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { getAddress, isAddress, verifyMessage, type Address } from 'viem'
import { foundry } from 'viem/chains'
import { createSiweMessage } from 'viem/siwe'
import { chain, one, sql, tx } from '../../../packages/storage/db'

const challengeLifetime = 5 * 60
const sessionLifetime = 8 * 3600
const randomId = () => randomBytes(24).toString('hex')
const cookie = (name: string, value: string, maxAge: number) =>
  name + '=' + value + '; Path=/api/wallet; HttpOnly; SameSite=Strict; Max-Age=' + maxAge

export default async function wallet(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  const host = req.headers.host ?? ''
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host) || !chain) {
    return res.status(404).json({ message: '外部钱包需要本机 EVM 模式。' })
  }
  const origin = 'http://' + host
  const { action } = req.query
  const sessionId = req.cookies.yd_wallet ?? ''
  const challengeId = req.cookies.yd_wallet_challenge ?? ''
  if (action === 'session' && req.method === 'GET') {
    const session = one(
      'SELECT address,expires FROM wallet_sessions WHERE id=? AND origin=? AND expires>?',
      sessionId, origin, Date.now(),
    )
    return res.json({ address: session?.address ?? null })
  }
  if (
    req.method !== 'POST' ||
    req.headers.origin !== origin ||
    !req.headers['content-type']?.startsWith('application/json')
  ) {
    return res.status(403).json({ message: '请求来源或方法无效。' })
  }
  if (action === 'challenge') {
    const { address, chainId } = req.body ?? {}
    if (typeof address !== 'string' || !isAddress(address) || chainId !== foundry.id) {
      return res.status(400).json({ message: '请先连接本地网络上的钱包账户。' })
    }
    const id = randomId()
    const now = new Date()
    const expires = new Date(now.getTime() + challengeLifetime * 1000)
    const message = createSiweMessage({
      domain: host,
      address: getAddress(address),
      statement: 'Sign in to YD Nexus with this wallet.',
      uri: origin + '/wallet',
      scheme: 'http',
      version: '1',
      chainId,
      nonce: randomId(),
      issuedAt: now,
      expirationTime: expires,
    })
    tx(() => {
      sql('DELETE FROM wallet_challenges WHERE expires<=? OR (id=? AND origin=?)', now.getTime(), challengeId, origin)
      sql('INSERT INTO wallet_challenges VALUES(?,?,?,?,?)', id, origin, getAddress(address), message, expires.getTime())
    })
    res.setHeader('Set-Cookie', cookie('yd_wallet_challenge', id, challengeLifetime))
    return res.json({ message })
  }
  if (action === 'login') {
    const signature = req.body?.signature
    const challenge = one(
      'SELECT address,message FROM wallet_challenges WHERE id=? AND origin=? AND expires>?',
      challengeId, origin, Date.now(),
    )
    if (
      !challenge ||
      typeof signature !== 'string' ||
      !/^0x[0-9a-fA-F]{130}$/.test(signature) ||
      !await verifyMessage({
        address: challenge.address as Address,
        message: challenge.message,
        signature: signature as `0x${string}`,
      }).catch(() => false)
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
      cookie('yd_wallet', id, sessionLifetime),
      cookie('yd_wallet_challenge', '', 0),
    ])
    return res.json({ address: challenge.address })
  }
  if (action === 'logout') {
    tx(() => {
      sql('DELETE FROM wallet_sessions WHERE id=? AND origin=?', sessionId, origin)
      sql('DELETE FROM wallet_challenges WHERE id=? AND origin=?', challengeId, origin)
    })
    res.setHeader('Set-Cookie', [cookie('yd_wallet', '', 0), cookie('yd_wallet_challenge', '', 0)])
    return res.json({ address: null })
  }
  return res.status(404).json({ message: '钱包操作不存在。' })
}
