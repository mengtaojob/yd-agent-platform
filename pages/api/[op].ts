import { resolveToken, saveToken } from '../../packages/storage/agent-token'
import { remotePort } from '../../packages/agent-sdk/remote'
import { sessionName } from '../../packages/storage/session-name'
import { trimEvents } from '../../packages/domain/events'
import { servicePort } from '../../packages/agent-sdk/ports.mjs'
import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { db, one, sql, read, tx, blocked, chain, reset, save } from '../../packages/storage/db'
import { check, str, get, snapshot, walletScene } from '../../packages/domain/core'
import { call } from '../../packages/agent-sdk/gateway'
import { command, endpoint } from '../../packages/domain/actions'
import type { Row } from '../../packages/domain/model'
import { platformRequest, platformSession } from '../../packages/storage/platform-auth'
import { platformOrigin, walletMode } from '../../packages/storage/platform-mode'

// 只允许演示会话调用的动作名。
const demoActions = new Set(['switch', 'scene', 'connect', 'reset', 'clock', 'vote'])
/** 主站 send 的 API 入口。req 提供路由动作 op、请求体及幂等键，res 返回操作结果和用户快照。 */
export default async function api(req: NextApiRequest, res: NextApiResponse) {
  const trace = randomUUID(),
    op = String(req.query.op),
    d = req.body ?? {},
    key = req.headers['idempotency-key']
  res.setHeader('Cache-Control', 'no-store')
  try {
    const auth = walletMode ? platformSession(req) : undefined
    const unauthorized = () => res.status(401).json({ message: '请先签名登录平台账号。' })
    if (walletMode) {
      if (!platformRequest(req, req.method !== 'GET')) return res.status(403).json({ message: '请求来源无效。' })
      if (!auth || (req.headers['x-yd-wallet'] && req.headers['x-yd-wallet'] !== auth.address)) return unauthorized()
      if (demoActions.has(op)) return res.status(403).json({ message: '此操作仅在演示模式开放。' })
    } else {
      check(/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || ''), '仅限本机')
      check(!req.headers.origin || req.headers.origin === 'http://' + req.headers.host, '来源不符')
    }
    check(
      op === 'state'
        ? req.method === 'GET'
        : req.method === 'POST' &&
            typeof key === 'string' &&
            key.length > 0 &&
            key.length <= 128 &&
            req.headers['content-type']?.startsWith('application/json'),
      '缺少幂等键或方法不符',
    )
    let sid = auth?.id ?? req.cookies[sessionName(req.headers.host, 'yd')] ?? ''
    if (!auth && !one('SELECT id FROM sessions WHERE id=?', sid)) {
      sid = randomUUID()
      sql('INSERT INTO sessions(id,user,scene) VALUES(?,?,?)', sid, 'mint', chain ? '本机链' : '快照')
      res.setHeader('Set-Cookie', sessionName(req.headers.host, 'yd') + '=' + sid + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800')
    }
    // 将钱包账户与演示 Cookie 解析成统一的用户、场景及连接状态。
    const session = () => auth
      ? { user: auth.user, scene: walletScene, disconnected: 0 }
      : one('SELECT * FROM sessions WHERE id=?', sid)!
    check(!op.startsWith('_'))
    let sample = ''
    if (op === 'probe') {
      const port = endpoint(d.endpoint)
      const remote = port === remotePort
      const { user, scene } = session()
      const previous = remote && d.id ? read(scene).agents.find(a => a.id === d.id) : undefined
      const token = remote ? resolveToken(scene, user, d.endpoint, d.accessToken, previous) : undefined
      const b = {
        traceId: trace, attempt: 1, input: { prompt: str(d.sample) },
        ...(remote ? { taskId: trace, agentId: previous?.id || 'probe', version: previous?.v || 1,
          slotId: 0, async: d.mode === '异步', round: 0 } : {}),
      }
      const response = await call(port, remote ? d.endpoint : d.endpoint.split('/').pop(), b, remote ? 30000 : 5000, token)
      check(session().user === user && session().scene === scene, '会话已切换')
      sample = JSON.stringify({ request: b, response }, null, 2)
    }
    let chainScope: string | undefined
    if (auth && !platformSession(req)) return unauthorized()
    // 幂等记录与业务变更在一个事务内写入，scope 包含场景代次、用户与会话。
    const result = tx(() => {
      const { user, scene, disconnected } = session(),
        s = read(scene)
      if (op === 'state') return {}
      const expected = req.headers['x-yd-context']
      if (expected) check(expected === user + '/' + s.generation, '身份或场景已变化，请重新核对后提交')
      if (op === 'probe') return { sample }
      const scope = [scene, s.generation, user, sid].join('/'),
        hash = createHash('sha256')
          .update(op + JSON.stringify(d))
          .digest('hex'),
        prior = one('SELECT * FROM commands WHERE scope=? AND key=?', scope, key)
      if (chain && ['judge', 'recheck'].includes(op)) chainScope = scope
      if (prior) {
        check(prior.hash === hash, '幂等键冲突')
        return JSON.parse(prior.result)
      }
      check(!blocked(scene), '正在等待链上确认')
      if (chain && ['promoteAgent', 'sendYD', 'dispute'].includes(op)) {
        const { nexus } = JSON.parse(readFileSync('.local/deployment.json', 'utf8'))
        const requiredMethod = op === 'dispute' ? 'reviewTimeout' : op
        check(
          nexus.abi.some((item: Row) => item.type === 'function' && item.name === requiredMethod),
          '当前本机链合约版本不支持此操作，请使用独立的新部署',
        )
      }
      let result: Row = {}
      if (op === 'switch') {
        get(s, d.who)
        sql('UPDATE sessions SET user=?,disconnected=0 WHERE id=?', d.who, sid)
      } else if (op === 'scene') {
        check(!chain && ['快照', '从发布开始', '故障演练'].includes(d.scene))
        sql('UPDATE sessions SET scene=? WHERE id=?', d.scene, sid)
      } else if (op === 'connect') sql('UPDATE sessions SET disconnected=1-disconnected WHERE id=?', sid)
      else if (op === 'reset') {
        check(d.confirm === true)
        reset(scene)
      } else {
        check(
          !disconnected ||
            ![
              'authorize',
              'revoke',
              'lock',
              'accept',
              'claim',
              'promoteAgent',
              'sendYD',
              'hire',
              'dispute',
              'judge',
              'yield',
              'retryPay',
              'recheck',
              'cancel',
            ].includes(op),
          '请在钱包连接演示账户',
        )
        // 对应页面 send 发来的任务版本，避免按过期的预算或交付要求操作。
        if (d.expectedVersion != null) {
          const t = s.tasks.find((t) => t.id === d.id)
          check(t && (t.version ?? 1) === d.expectedVersion, '任务内容已变更，请重新核对预算与交付要求')
        }
        if (op === 'register' || op === 'repair') {
          const { accessToken, ...fields } = d
          const previous = s.agents.find(a => a.id === fields.id)
          result = command(s, user, op, fields)
          saveToken(scene, s.agents.find(a => a.id === result.id)!, accessToken, previous)
        } else result = command(s, user, op, d)
        if (chainScope && s.moves.length === 1) s.moves[0].command = { scope, key }
        save(s)
      }
      sql('INSERT INTO commands VALUES(?,?,?,?)', scope, key, hash, JSON.stringify(result))
      return result
    })
    const { user, scene, disconnected } = session()
    if (chain && op !== 'state') {
      const deadline = Date.now() + 8000
      while (blocked(scene) && Date.now() < deadline) await new Promise((ok) => setTimeout(ok, 100))
      check(!blocked(scene), '等待链上确认超时，请查看本机链和索引服务，恢复后自动核验')
      if (chainScope) {
        const saved = one('SELECT result FROM commands WHERE scope=? AND key=?', chainScope, key)
        const rejected = saved && JSON.parse(saved.result).chainRejected
        check(!rejected, rejected)
      }
    }
    if (auth && !platformSession(req)) return unauthorized()
    check(session().user === user && session().scene === scene, '会话已切换，请刷新查看结果')
    // 合并最近在线信息，按当前用户过滤后生成前端状态。
    const state = tx(() => {
      const now = Date.now()
      const dataOnline = auth
        ? db.prepare(
            `SELECT DISTINCT w.account_id AS user FROM account_sessions s JOIN account_wallets w
             ON w.address=s.address WHERE s.origin=? AND s.last_seen>? AND s.expires>?`,
          )
        : db.prepare('SELECT DISTINCT user FROM sessions JOIN presence ON sid=sessions.id WHERE scene=? AND at>?')
      if (auth) {
        sql('UPDATE account_sessions SET last_seen=? WHERE id=? AND last_seen<?', now, sid, now - 2000)
      } else {
        sql(
          'INSERT INTO presence VALUES(?,?) ON CONFLICT(sid) DO UPDATE SET at=excluded.at WHERE presence.at < excluded.at-2000',
          sid, now,
        )
      }
      const online = new Set(
        (auth ? dataOnline.all(platformOrigin().origin, now - 8000, now) : dataOnline.all(scene, now - 8000))
          .map((row) => row.user),
      )
      const data = snapshot(read(scene), user, !!disconnected)
      for (const room of data.rooms) room.online = room.seats.filter((who: string) => online.has(who))
      return data
    })
    if (state.operator) {
      // 健康探测在数据库锁外并行进行，只访问内置进程。
      state.services = await Promise.all(
        [4711, 4712, 4713, 4714, 4715, ...(process.env.YD_DRAMA === 'yes' ? [4717] : [])].map(
          async (port) => {
            try {
              const r = await fetch('http://127.0.0.1:' + servicePort(port) + '/health', {
                redirect: 'error',
                signal: AbortSignal.timeout(450),
              })
              return { port, online: r.ok && (await r.json()).port === port }
            } catch {
              return { port, online: false }
            }
          },
        ),
      )
      state.online = one('SELECT count(*) n FROM workers WHERE at>?', Date.now() - 5000)?.n
    }
    if (auth && !platformSession(req)) return unauthorized()
    if (op === 'state') trimEvents(state, req.headers['x-yd-events'])
    state.confirming = blocked(scene)
    res.json({ ...result, state })
  } catch (e: any) {
    const message = e.message || '操作失败'
    res
      .status(message.includes('权限') ? 403 : 409)
      .json({ code: 'YD_REJECTED', message, retry: message.includes('等待'), trace })
  }
}
