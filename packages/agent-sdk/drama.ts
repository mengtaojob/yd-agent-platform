import { createHmac, createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { check, type Row } from '../domain/model'
import { servicePort } from './ports.mjs'

// 产物 ID 必须为小写 UUID v4，短剧交付验证和媒体读取共用。
export const assetPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
// 按当前数据库名定位短剧视频与字幕的本地目录。
export const mediaRoot = () =>
  resolve('.local', 'drama-' + (process.env.YD_DB || (process.env.YD_MODE === 'EVM' ? 'evm' : 'sim')))
/** 向短剧服务发送动作 action（运行、查状态或取消），request 为对应作业参数。 */
export async function dramaRequest(action: 'run' | 'status' | 'cancel', request: Row) {
  const secret = process.env.YD_SECRET
  check(secret && secret.length >= 20, '短剧服务需要签名')
  const key = createHmac('sha256', secret).update('drama-v1').digest('hex')
  const body = JSON.stringify({ ...request, time: Date.now() })
  const response = await fetch('http://127.0.0.1:' + servicePort(4717) + '/' + action, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(4500),
    body,
    headers: {
      'content-type': 'application/json',
      'x-yd': createHmac('sha256', key).update(body).digest('hex'),
    },
  })
  if (!response.ok)
    throw Error(
      (response.status >= 400 && response.status < 500 ? '永久' : '') +
        '短剧服务 HTTP ' +
        response.status,
    )
  return (await response.json()) as Row
}
/** 核验交付 out 与原始简报 prompt 对应，并校验本地视频和字幕文件。 */
export function validateMovie(out: Row, prompt: string) {
  const v = out.output
  check(
    out.status === 'completed' &&
      v?.type === 'video' &&
      v.echo === prompt &&
      v.seconds === 30 &&
      v.format === 'animatic' &&
      assetPattern.test(out.runId) &&
      v.assetId === out.runId &&
      v.url === '/api/order-media?id=' + v.assetId,
    '永久错误 · 短剧交付不匹配',
  )
  const dir = mediaRoot() + '/' + v.assetId
  const file = dir + '/episode.mp4'
  check(
    statSync(file).size < 128 * 1024 * 1024 && statSync(dir + '/captions.vtt').size < 100000,
    '短剧文件过大',
  )
  const bytes = readFileSync(file)
  check(
    bytes.toString('ascii', 4, 8) === 'ftyp' &&
      createHash('sha256').update(bytes).digest('hex') === v.sha256 &&
      readFileSync(dir + '/captions.vtt', 'utf8').startsWith('WEBVTT'),
    '永久错误 · 媒体校验失败',
  )
}
