import { sessionName } from '../../../packages/storage/session-name'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { createPublicClient, getAddress, http, isAddress, parseAbi, type Address } from 'viem'
import { sepolia } from 'viem/chains'
import { writeCopy } from '../../../packages/agent-sdk/copywriter'
import { copyPrefix } from '../../../packages/agent-sdk/copy-order'
import { sepoliaConfig } from '../../../packages/storage/sepolia.mjs'
import { sepoliaWalletStore } from '../../../packages/storage/sepolia-wallet'

const abi = parseAbi([
  'function tasks(address,uint256) view returns (address,uint64,uint8,address,uint256,string)',
])

/** TaskWallet 的文案交付接口。req.body 提供 owner、链上订单 id 和只读开关 readOnly，res 返回成稿或处理状态。 */
export default async function copy(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  const host = req.headers.host ?? ''
  const origin = 'http://' + host
  const author = process.env.YD_COPY_AUTHOR
  if (process.env.YD_WALLET_NETWORK !== 'sepolia' || !author || !isAddress(author))
    return res.status(404).json({ message: '未配置文案作者' })
  if (
    req.method !== 'POST' ||
    !/^(127\.0\.0\.1|localhost):\d+$/.test(host) ||
    req.headers.origin !== origin ||
    !req.headers['content-type']?.startsWith('application/json')
  )
    return res.status(403).json({ message: '请求来源无效' })
  const { one, sql } = sepoliaWalletStore()
  const session = one(
    'SELECT address FROM wallet_sessions WHERE id=? AND origin=? AND expires>?',
    req.cookies[sessionName(host, 'yd_wallet')] ?? '',
    origin,
    Date.now(),
  )
  if (!session || session.address !== req.body?.owner)
    return res.status(401).json({ message: '请重新签名登录' })
  const id = req.body?.id
  if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id))
    return res.status(400).json({ message: '订单编号无效' })
  const owner = session.address as Address
  const cfg = sepoliaConfig()
  const client = createPublicClient({
    chain: sepolia,
    transport: http(cfg.rpcUrl, { timeout: 8000, retryCount: 1 }),
    cacheTime: 0,
  })
  const lease = randomUUID()
  try {
    const deployment = JSON.parse(readFileSync(cfg.deploymentFile, 'utf8'))
    const address = deployment.taskEscrow
    if (
      !deployment.ready ||
      deployment.rehearsal !== cfg.rehearsal ||
      deployment.chainId !== sepolia.id ||
      !isAddress(address) ||
      (await client.getChainId()) !== sepolia.id
    )
      throw Error('部署不符')
    /** 在固定区块读取当前订单，核对作者、代币和金额后提取链上简报。 */
    async function load() {
      const block = await client.getBlock()
      const [payee, deadline, state, token, amount, title] = await client.readContract({
        address,
        abi,
        functionName: 'tasks',
        args: [owner, BigInt(id)],
        blockNumber: block.number,
      })
      const brief = title.slice(copyPrefix.length).trim()
      if (
        payee !== getAddress(author!) ||
        token !== deployment.yd ||
        amount !== 1n ||
        !title.startsWith(copyPrefix) ||
        !brief
      )
        return null
      const key = JSON.stringify([
        deployment.chainId,
        address,
        owner,
        id,
        title,
        payee,
        deadline.toString(),
      ])
      return { key, brief, open: state === 1 && block.timestamp < deadline }
    }
    const task = await load()
    if (!task) return res.status(409).json({ message: '未找到对应的 1 YD 文案订单，请核对链上状态' })
    const saved = one('SELECT result FROM copy_deliveries WHERE task=?', task.key)
    if (saved?.result) return res.json(JSON.parse(String(saved.result)))
    if (!task.open || req.body.readOnly === true) return res.json({ closed: true })
    const now = Date.now()
    // 同一订单只保留一份执行租约，超过三分钟的未完成租约可重领。
    const claim = sql(
      `INSERT INTO copy_deliveries(task,lease,started) VALUES(?,?,?)
      ON CONFLICT(task) DO UPDATE SET lease=excluded.lease,started=excluded.started
      WHERE result IS NULL AND started<?`,
      task.key,
      lease,
      now,
      now - 180000,
    )
    if (!claim.changes) return res.status(202).json({ pending: true })
    const delivery = await writeCopy(task.brief)
    const current = await load()
    if (!current || current.key !== task.key) throw Error('订单已变化')
    if (!current.open) {
      sql('DELETE FROM copy_deliveries WHERE lease=? AND result IS NULL', lease)
      return res.json({ closed: true })
    }
    if (
      !sql(
        'UPDATE copy_deliveries SET result=? WHERE task=? AND lease=? AND result IS NULL',
        JSON.stringify(delivery),
        task.key,
        lease,
      ).changes
    )
      throw Error('执行已失效')
    return res.json(delivery)
  } catch {
    sql('DELETE FROM copy_deliveries WHERE lease=? AND result IS NULL', lease)
    return res.status(503).json({ message: '链上校验或本地模型执行失败，可重试。到期后可退款。' })
  }
}
