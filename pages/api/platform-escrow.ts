import { randomUUID } from 'node:crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { getAddress, isAddress, type Hex } from 'viem'
import { escrowReceipt, escrowSnapshot, platformEscrow } from '../../packages/chain/platform-escrow'
import { platformTaskLabel, taskEscrowAbi, type ChainTask } from '../../packages/chain/task-escrow'
import { db, one, sql } from '../../packages/storage/db'
import { platformRequest, platformSession } from '../../packages/storage/platform-auth'
import { walletMode } from '../../packages/storage/platform-mode'

/** 用平台任务 ID id 查找 SQLite 记录，忽略非字符串输入。 */
const task = (id: unknown) =>
  typeof id === 'string' ? one('SELECT * FROM platform_chain_tasks WHERE id=?', id) as ChainTask | undefined : undefined

/** PlatformTasks 的接口。req 提供平台任务 ID 和动作参数，res 返回可见任务及链上核验结果。 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (!walletMode) return res.status(404).end()
  const write = req.method === 'POST'
  if (!platformRequest(req, write) ||
      (req.method !== 'GET' && !write) ||
      (write && !req.headers['content-type']?.startsWith('application/json'))) return res.status(403).end()
  const session = platformSession(req)
  if (!session || req.headers['x-yd-wallet'] !== session.address) return res.status(401).json({ message: '请重新登录。' })
  const { action, id, title, brief, author, minutes, delivery, hash } = req.body ?? {}
  const current = task(write ? id : req.query.id)
  if ((write ? action !== 'create' : req.query.id !== undefined) &&
      (!current || (current.owner !== session.address && (!current.postHash || current.author !== session.address)))) {
    return res.status(404).json({ message: '任务不存在或无权查看。' })
  }

  if (!write && !current) {
    return res.json({ tasks: db.prepare(
      `SELECT * FROM platform_chain_tasks WHERE owner=? OR (author=? AND postHash IS NOT NULL)
       ORDER BY created DESC`,
    ).all(session.address, session.address) })
  }
  // delivery 为作者交付正文，仅允许有效托管期内提交一次。
  if (write && action === 'delivery' && current) {
    if (current.author !== session.address) return res.status(403).json({ message: '仅指定作者可以交付。' })
    if (typeof delivery !== 'string' || !delivery.trim() || delivery.length > 4000) {
      return res.status(400).json({ message: '请输入 1 至 4000 字的交付内容。' })
    }
    if (!sql(
      `UPDATE platform_chain_tasks SET delivery=?
       WHERE id=? AND postHash IS NOT NULL AND result IS NULL AND delivery IS NULL AND deadline>?`,
      delivery.trim(), current.id, Math.floor(Date.now() / 1000),
    ).changes) return res.status(409).json({ message: '任务已交付、到期或结算。' })
    return res.json({ task: task(current.id) })
  }

  try {
    const deployment = platformEscrow()
    if (!write && current) {
      if (current.escrow !== deployment.escrow || current.token !== deployment.token) {
        return res.json({ task: current, warning: '当前部署与此订单不匹配。' })
      }
      const network = await escrowSnapshot(deployment, current).catch(() => undefined)
      if (!platformSession(req)) return res.status(401).json({ message: '请重新登录。' })
      return res.json({ task: task(current.id), network, warning: network ? undefined : '暂时无法读取链上余额。' })
    }
    // title 与 brief 为标题和要求，author 为已注册钱包，minutes 为交付时长。
    if (action === 'create') {
      if (typeof title !== 'string' || !title.trim() || title.length > 100 ||
          typeof brief !== 'string' || !brief.trim() || brief.length > 2000 ||
          typeof author !== 'string' || !isAddress(author) || getAddress(author) === session.address ||
          getAddress(author) === deployment.escrow || !Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
        return res.status(400).json({ message: '请填写标题、任务要求、另一钱包的地址及有效期限。' })
      }
      const recipient = getAddress(author)
      if (!one('SELECT address FROM account_wallets WHERE address=?', recipient)) {
        return res.status(400).json({ message: '请让指定作者先用此钱包登录主站。' })
      }
      const key = randomUUID()
      sql(
        `INSERT INTO platform_chain_tasks(id,owner,author,escrow,token,title,brief,minutes,created)
         VALUES(?,?,?,?,?,?,?,?,?)`,
        key, session.address, recipient, deployment.escrow, deployment.token, title.trim(), brief.trim(), minutes, Date.now(),
      )
      return res.status(201).json({ task: task(key) })
    }
    // 以固定区块中的 count 计算下一订单序号，供钱包 post 使用。
    if (action === 'prepare' && current) {
      if (current.owner !== session.address) return res.status(403).json({ message: '仅发单人可以托管。' })
      if (current.postHash || current.escrow !== deployment.escrow || current.token !== deployment.token) {
        return res.status(409).json({ message: '订单已经托管或部署已变更。' })
      }
      const network = await escrowSnapshot(deployment, current)
      const contract = { address: deployment.escrow, abi: taskEscrowAbi, blockNumber: BigInt(network.block) }
      const count = await deployment.rpc.readContract({ ...contract, functionName: 'count', args: [current.owner] })
      if (current.preparedId && BigInt(current.preparedId) <= count) {
        const posted = await deployment.rpc.readContract({
          ...contract, functionName: 'tasks', args: [current.owner, BigInt(current.preparedId)],
        })
        if (posted[5] === platformTaskLabel(current.id)) {
          return res.status(409).json({ message: '此单已上链，请同步钱包中的托管交易哈希。' })
        }
      }
      if (!platformSession(req)) return res.status(401).json({ message: '请重新登录。' })
      sql('UPDATE platform_chain_tasks SET preparedId=? WHERE id=? AND preparedId IS ? AND postHash IS NULL',
        (count + 1n).toString(), current.id, current.preparedId)
      return res.json({ task: task(current.id), network })
    }
    if (action !== 'confirm' || !current || typeof hash !== 'string' || !/^0x[a-fA-F0-9]{64}$/.test(hash)) {
      return res.status(400).json({ message: '无效的交易哈希。' })
    }
    if (current.owner !== session.address) return res.status(403).json({ message: '仅发单人可以同步交易。' })
    // confirm 携带钱包交易 hash，服务端核对 Posted 或 Settled 后再更新平台任务。
    const txHash = hash.toLowerCase() as Hex
    if (current.postHash === txHash || current.settleHash === txHash) return res.json({ task: current })
    if (current.result) return res.status(409).json({ message: '此订单已结算。' })
    const evidence = await escrowReceipt(deployment, current, txHash)
    if (!platformSession(req)) return res.status(401).json({ message: '请重新登录。' })
    if (evidence?.pending) return res.status(202).json({ message: '正在等待链上确认，请稍后同步。' })
    if (!evidence) return res.status(409).json({ message: '交易回执与此任务不匹配。' })
    const update = evidence.orderId
      ? sql(
        'UPDATE platform_chain_tasks SET postHash=?,orderId=?,deadline=? WHERE id=? AND postHash IS NULL',
        txHash, evidence.orderId, evidence.deadline, current.id,
      )
      : sql(
        'UPDATE platform_chain_tasks SET settleHash=?,result=? WHERE id=? AND result IS NULL AND postHash=?',
        txHash, evidence.result, current.id, current.postHash,
      )
    const updated = task(current.id)
    if (!update.changes && updated?.postHash !== txHash && updated?.settleHash !== txHash) {
      return res.status(409).json({ message: '订单状态已变化，请刷新后重试。' })
    }
    return res.json({ task: updated })
  } catch (error) {
    if (error instanceof Error && error.name === 'TransactionReceiptNotFoundError') {
      return res.status(202).json({ message: '交易尚未入块，请稍后同步。' })
    }
    return res.status(503).json({ message: 'Sepolia 托管暂不可用，请检查部署配置或稍后重试。' })
  }
}
