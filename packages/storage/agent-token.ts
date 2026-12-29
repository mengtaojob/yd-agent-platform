import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { bearer, remotePort } from '../agent-sdk/remote'
import { check, type Agent } from '../domain/model'
import { one, sql } from './db'

function masterKey() {
  const configured = process.env.YD_AGENT_KEY
  if (configured !== undefined) {
    check(/^[a-f\d]{64}$/i.test(configured), 'YD_AGENT_KEY 需要 64 位十六进制字符')
    return Buffer.from(configured, 'hex')
  }
  const file = '.local/agent.key'
  try {
    writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 })
  } catch (e: any) {
    if (e.code !== 'EEXIST') throw Error('无法创建 Agent 凭证密钥')
  }
  const key = readFileSync(file)
  check(key.length === 32, 'Agent 凭证密钥长度错误')
  return key
}

const binding = (scene: string, a: Agent) =>
  Buffer.from(JSON.stringify([scene, a.owner, a.id, a.v, a.endpoint]))

export function readToken(scene: string, a: Agent) {
  const row = one('SELECT * FROM agent_credentials WHERE scene=? AND agent=?', scene, a.id)
  check(row, '请重新填写授权 Token')
  try {
    const dec = createDecipheriv('aes-256-gcm', masterKey(), row.nonce)
    dec.setAAD(binding(scene, a))
    dec.setAuthTag(row.tag)
    return Buffer.concat([dec.update(row.cipher), dec.final()]).toString()
  } catch {
    throw Error('授权凭证无法读取，请核对密钥或重新填写 Token')
  }
}

export function resolveToken(
  scene: string,
  owner: string,
  endpoint: string,
  value: unknown,
  previous?: Agent,
) {
  if (value !== '' && value != null) return bearer(value)
  check(
    previous &&
      previous.owner === owner &&
      previous.endpoint === endpoint &&
      previous.port === remotePort,
    '首次接入或更换地址，请输入授权 Token',
  )
  return readToken(scene, previous)
}

// 与 register 共用事务，更新地址、密钥或切回本机均替换原凭证。
export function saveToken(scene: string, a: Agent, value: unknown, previous?: Agent) {
  if (a.port !== remotePort) {
    sql('DELETE FROM agent_credentials WHERE scene=? AND agent=?', scene, a.id)
    return
  }
  const token = resolveToken(scene, a.owner, a.endpoint, value, previous)
  const nonce = randomBytes(12)
  const enc = createCipheriv('aes-256-gcm', masterKey(), nonce)
  enc.setAAD(binding(scene, a))
  const cipher = Buffer.concat([enc.update(token), enc.final()])
  sql(
    'INSERT OR REPLACE INTO agent_credentials VALUES(?,?,?,?,?)',
    scene,
    a.id,
    nonce,
    enc.getAuthTag(),
    cipher,
  )
}
