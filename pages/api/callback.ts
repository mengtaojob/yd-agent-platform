import type { NextApiRequest, NextApiResponse } from 'next'
import { verify } from '../../packages/agent-sdk/gateway'
import { tx, one, read, save, blocked } from '../../packages/storage/db'
import { audit } from '../../packages/domain/core'
/** 接收演示 Agent 的签名回调。req 携带 traceId 和 result，res 返回接收结果或拒绝状态。 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    verify(req.body, String(req.headers['x-yd']))
    tx(() => {
      const { traceId, result } = req.body
      const row = one("SELECT scene,key FROM queue WHERE json_extract(payload,'$.trace')=?", traceId)
      if (!row || blocked(row.scene)) return
      const s = read(row.scene),
        j = s.jobs.find((x) => x.key === row.key)!
      const valid =
        !j.callback &&
        j.status === '执行中' &&
        j.trace === result.traceId &&
        j.id === result.taskId &&
        j.i === result.slotId &&
        j.v === result.version &&
        ['completed', 'failed'].includes(result.status) &&
        (j.try || 1) === result.attempt &&
        result.agentId === (j.agent || j.id)
      if (valid) j.callback = result.status
      audit(s, (valid ? '签名回调' : '迟到或重复回调') + ' ' + traceId)
      save(s)
    })
    res.json({ received: true })
  } catch {
    res.status(403).end()
  }
}
