import { randomBytes } from 'node:crypto'
import { verifyMessage, type Address } from 'viem'
import { createSiweMessage } from 'viem/siwe'

// 挑战和会话的有效期配置均以秒计。
export const challengeLifetime = 5 * 60
export const sessionLifetime = 8 * 3600
// 生成挑战随机数及会话令牌所用的十六进制随机 ID。
export const randomId = () => randomBytes(24).toString('hex')

/** 生成 SIWE 签名文本。origin 为站点来源，address 为钱包，chainId 为链号，path 为签名 URI 路径，statement 为用途提示。 */
export function walletChallenge(origin: string, address: Address, chainId: number, path: string, statement: string) {
  const url = new URL(origin)
  const now = new Date()
  const expires = new Date(now.getTime() + challengeLifetime * 1000)
  const message = createSiweMessage({
    domain: url.host,
    address,
    statement,
    uri: origin + path,
    scheme: url.protocol.slice(0, -1),
    version: '1',
    chainId,
    nonce: randomId(),
    issuedAt: now,
    expirationTime: expires,
  })
  return { message, now: now.getTime(), expires: expires.getTime() }
}

/** 验证签名 signature 是否由 challenge 中的钱包对原始消息生成。 */
export async function validWalletSignature(challenge: { address: Address; message: string }, signature: unknown) {
  return typeof signature === 'string' &&
    /^0x[0-9a-fA-F]{130}$/.test(signature) &&
    await verifyMessage({
      address: challenge.address,
      message: challenge.message,
      signature: signature as `0x${string}`,
    }).catch(() => false)
}
