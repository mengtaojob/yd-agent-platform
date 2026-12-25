import { createHash } from 'node:crypto'
import type { NextApiRequest } from 'next'
import { getAddress, type Address } from 'viem'
import { one } from './db'
import { platformOrigin } from './platform-mode'

type PlatformCookie = 'session' | 'challenge'
// id 为会话令牌摘要，user 为平台账户 ID，address 为绑定的钱包地址。
type PlatformSession = {
  id: string
  user: string
  address: Address
}

/** 按部署来源和用途 kind 生成账户会话或挑战 Cookie 名。 */
function cookieName(kind: PlatformCookie) {
  const origin = platformOrigin()
  // Cookie 无端口隔离，给每个配置的站点分配专用名称。
  const scope = createHash('sha256').update(origin.origin).digest('hex').slice(0, 16)
  return (origin.protocol === 'https:' ? '__Host-' : '') + 'yd_platform_' + kind + '_' + scope
}

/** 从请求 req 读取用途为 kind 的 Cookie，返回数据库使用的摘要或空字符串。 */
export function platformToken(req: NextApiRequest, kind: PlatformCookie) {
  const token = req.cookies[cookieName(kind)] ?? ''
  return /^[a-f0-9]{48}$/.test(token) ? hashToken(token) : ''
}

/** 序列化用途 kind 的 Cookie，value 为令牌，maxAge 为有效秒数（0 清除）。 */
export function platformCookie(kind: PlatformCookie, value: string, maxAge: number) {
  return cookieName(kind) + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge +
    (platformOrigin().protocol === 'https:' ? '; Secure' : '')
}

/** 将浏览器持有的随机令牌 token 转成数据库索引使用的摘要。 */
export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

/** 校验请求 req 的站点 Host；write 为 true 时同时要求 Origin 匹配。 */
export function platformRequest(req: NextApiRequest, write = false) {
  const url = platformOrigin()
  return req.headers.host === url.host && (!write || req.headers.origin === url.origin)
}

/** 用请求 req 的会话 Cookie 查找当前站点尚未过期的钱包账户。 */
export function platformSession(req: NextApiRequest): PlatformSession | undefined {
  if (!platformRequest(req)) return
  const row = one(
    `SELECT s.id, w.account_id AS user, w.address FROM account_sessions s
     JOIN account_wallets w ON w.address=s.address WHERE s.id=? AND s.origin=? AND s.expires>?`,
    platformToken(req, 'session'), platformOrigin().origin, Date.now(),
  )
  if (row) return { id: row.id, user: row.user, address: getAddress(row.address) }
}
