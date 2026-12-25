import type { NextApiRequest, NextApiResponse } from 'next'
import { db, chain } from '../../packages/storage/db'
/** 查询本地 EVM 已索引日志。req.query.hash 为交易哈希，res 返回按日志下标排序的事件摘要。 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const h = String(req.query.hash)
  if (!chain || !/^0x[a-f0-9]{64}$/.test(h)) return res.status(404).end()
  const events = db
    .prepare('SELECT chain,contract,tx,idx,block FROM chainlogs WHERE tx=? ORDER BY idx')
    .all(h)
  res
    .status(events.length ? 200 : 404)
    .json({
      events: events.map((e) => ({
        ...e,
        contract: String(e.contract).slice(0, 6) + '…' + String(e.contract).slice(-4),
      })),
    })
}
