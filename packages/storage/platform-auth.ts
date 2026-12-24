import { createHash } from 'node:crypto'
import type { NextApiRequest } from 'next'
import { getAddress, type Address } from 'viem'
import { one } from './db'
import { platformOrigin } from './platform-mode'

type PlatformCookie = 'session' | 'challenge'
type PlatformSession = {
  id: string
  user: string
  address: Address
}

function cookieName(kind: PlatformCookie) {
  const origin = platformOrigin()
  // Cookie 无端口隔离，给每个配置的站点分配专用名称。
  const scope = createHash('sha256').update(origin.origin).digest('hex').slice(0, 16)
  return (origin.protocol === 'https:' ? '__Host-' : '') + 'yd_platform_' + kind + '_' + scope
}

export function platformToken(req: NextApiRequest, kind: PlatformCookie) {
  const token = req.cookies[cookieName(kind)] ?? ''
  return /^[a-f0-9]{48}$/.test(token) ? hashToken(token) : ''
}

export function platformCookie(kind: PlatformCookie, value: string, maxAge: number) {
  return cookieName(kind) + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge +
    (platformOrigin().protocol === 'https:' ? '; Secure' : '')
}

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function platformRequest(req: NextApiRequest, write = false) {
  const url = platformOrigin()
  return req.headers.host === url.host && (!write || req.headers.origin === url.origin)
}

export function platformSession(req: NextApiRequest): PlatformSession | undefined {
  if (!platformRequest(req)) return
  const row = one(
    `SELECT s.id, w.account_id AS user, w.address FROM account_sessions s
     JOIN account_wallets w ON w.address=s.address WHERE s.id=? AND s.origin=? AND s.expires>?`,
    platformToken(req, 'session'), platformOrigin().origin, Date.now(),
  )
  if (row) return { id: row.id, user: row.user, address: getAddress(row.address) }
}
