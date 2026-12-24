import { randomBytes } from 'node:crypto'
import { verifyMessage, type Address } from 'viem'
import { createSiweMessage } from 'viem/siwe'

export const challengeLifetime = 5 * 60
export const sessionLifetime = 8 * 3600
export const randomId = () => randomBytes(24).toString('hex')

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

export async function validWalletSignature(challenge: { address: Address; message: string }, signature: unknown) {
  return typeof signature === 'string' &&
    /^0x[0-9a-fA-F]{130}$/.test(signature) &&
    await verifyMessage({
      address: challenge.address,
      message: challenge.message,
      signature: signature as `0x${string}`,
    }).catch(() => false)
}
