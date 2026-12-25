import { servicePort } from '../../packages/agent-sdk/ports.mjs'
import express from 'express'
import { verify, signed, sleep } from '../../packages/agent-sdk/gateway'
import { direct, serve } from './a2a'
import type { Row } from '../../packages/domain/model'
import { execFileSync } from 'node:child_process'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
// 启动脚本传入 Agent 逻辑端口，cache 按 traceId 保存接收状态与结果。
const app = express(),
  port = Number(process.argv[2]),
  cache = new Map<string, Row>()
app.use(express.json({ limit: '64kb' }))
app.get('/health', (_, res) => res.json({ port, pid: process.pid }))
if (port === 4712) serve(app)
app.get('/status/:traceId', (req, res) => {
  const traceId = req.params.traceId
  if (req.header('x-yd') !== signed({ traceId })) return res.sendStatus(403)
  res.json(cache.get(traceId) || {})
})
/** 执行已验证的请求 b。path 选择正常或故障演示，b.node 指定协作节点类型。 */
async function run(b: Row, path: string): Promise<Row> {
  const { traceId, attempt, input, taskId, slotId, agentId, version } = b,
    prompt = String(input.prompt),
    out: Row = { traceId, taskId, slotId, agentId, version, attempt, status: 'completed', progress: 100 }
  await sleep(b.delay || 90)
  if (path === 'empty') return out
  if (b.node) {
    let text = b.node + ' · ' + prompt,
      trace = '',
      url = ''
    if (b.node === '分镜') ({ text, trace } = await direct(prompt))
    if (b.node === '剧本')
      text = '剧本《' + prompt + '》：从一个创意出发，多位创作者一起，让想象变成作品。'
    if (b.node === '画面') text = '画面 poly,dali,imi · ' + prompt
    if (b.node === '配音') {
      if (b.fail) throw Error('配音服务暂时离线')
      const token = createHash('sha256').update(b.traceId).update(prompt).digest('hex')
      execFileSync(
        '/usr/bin/say',
        ['-o', '.local/' + token + '.aiff', '--', '欢迎来到 Y D Nexus。' + prompt.slice(-34)],
        { timeout: 18000 },
      )
      text = '音轨 ' + token
    }
    if (b.node === '合成') {
      const audio = prompt.match(/音轨 ([a-f0-9]{64})/)?.[1],
        frames = prompt.match(/画面 (poly,dali,imi)/)?.[1]
      if (!audio || !frames || !existsSync('.local/' + audio + '.aiff')) throw Error('缺少音轨或画面')
      const list = '.local/' + audio + '.txt'
      writeFileSync(
        list,
        frames
          .split(',')
          .map((n) => "file '../public/artifacts/" + n + ".png'\nduration 4")
          .join('\n') + "\nfile '../public/artifacts/imi.png'\n",
      )
      mkdirSync('.local/video', { recursive: true })
      execFileSync(
        ffmpeg.path,
        [
          '-nostdin',
          '-loglevel',
          'error',
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          list,
          '-i',
          '.local/' + audio + '.aiff',
          '-vf',
          'scale=960:540,fps=24,format=yuv420p',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-c:a',
          'aac',
          '-t',
          '12',
          '.local/video/' + audio + '.mp4',
        ],
        { timeout: 25000 },
      )
      text = '社区宣传短片 · 三镜头与配音合成'
      url = '/api/video?id=' + audio
    }
    return { ...out, output: { text, trace, url } }
  }
  out.output =
    port === 4715
      ? { type: 'text', text: '本机示例 · ' + prompt + ' · 建议从目标、里程碑和交付标准展开。' }
      : { type: 'image', url: '/artifacts/' + ['poly', 'dali', 'imi', 'dali'][port - 4711] + '.png' }
  if (path === 'broken' && b.round === 3) out.output = { type: 'image', imageBase64: 'demo' }
  out.output.echo = path === 'irrelevant' ? '无关内容' : prompt
  return out
}
// 对应 gateway.call；异步任务先返回接收状态，再按同一 traceId 缓存并回调。
app.post('/:path', async (req, res) => {
  const b = req.body
  try {
    verify(b, req.header('x-yd') || '')
  } catch {
    return res.sendStatus(403)
  }
  const key = b.traceId
  if (cache.has(key)) return res.json(cache.get(key))
  const accepted = { traceId: key, status: 'accepted', progress: 20 }
  cache.set(key, accepted)
  if (b.async) res.status(202).json(accepted)
  let result: Row
  try {
    result = await run(b, req.params.path)
  } catch (e: any) {
    result = { ...b, status: 'failed', error: e.message.slice(0, 100) }
  }
  cache.set(key, result)
  console.log(port, key, result.status)
  if (!b.async) return res.json(result)
  const payload = { traceId: key, time: Date.now(), result }
  if (process.env.YD_CALLBACK_PORT)
    await fetch('http://127.0.0.1:' + Number(process.env.YD_CALLBACK_PORT) + '/api/callback', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yd': signed(payload) },
      body: JSON.stringify(payload),
      redirect: 'error',
    }).catch(() => {})
})
app.listen(servicePort(port), '127.0.0.1', () => console.log('Agent', port, process.pid))
