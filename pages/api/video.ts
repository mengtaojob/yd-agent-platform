import { sessionName } from '../../packages/storage/session-name'
import { readFileSync } from 'node:fs'
import type { NextApiRequest, NextApiResponse } from 'next'
import { one, read, tx } from '../../packages/storage/db'
import { platformSession } from '../../packages/storage/platform-auth'
import { walletMode } from '../../packages/storage/platform-mode'
import { walletScene } from '../../packages/domain/core'

/** 提供协作合成产物。req.query.id 为运行产物 ID，captions 控制字幕模式，res 写入 MP4 或 VTT。 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  const auth = walletMode ? platformSession(req) : undefined
  if (walletMode && !auth) return res.status(401).end()
  const id = String(req.query.id),
    session = auth ? { user: auth.user, scene: walletScene }
      : one('SELECT * FROM sessions WHERE id=?', req.cookies[sessionName(req.headers.host, 'yd')] || '')
  if (
    !session ||
    !/^[0-9a-f]{64}$/.test(id) ||
    !tx(() =>
      read(session.scene).runs.some(
        (r) => r.user === session.user && r.nodes.some((n: any) => n.url === '/api/video?id=' + id),
      ),
    )
  )
    return res.status(403).end()
  if (req.query.captions) {
    const run = tx(() =>
      read(session.scene).runs.find(
        (r) => r.user === session.user && r.nodes.some((n: any) => n.url === '/api/video?id=' + id),
      ),
    )
    const text = String(run?.nodes.find((n: any) => n.name === '配音')?.input || '')
      .slice(-34)
      .replace(/[<>\r\n]/g, ' ')
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8')
    return res.end(
      'WEBVTT\n\n00:00.000 --> 00:03.000\n欢迎来到 YD Nexus。\n\n00:03.000 --> 00:12.000\n' +
        text +
        '\n',
    )
  }
  res.setHeader('Content-Type', 'video/mp4')
  res.end(readFileSync('.local/video/' + id + '.mp4'))
}
