import { readToken } from '../../packages/storage/agent-token'
import { remotePort } from '../../packages/agent-sdk/remote'
import { randomUUID } from 'node:crypto'
import { tx, sql, one, read, save, blocked, db } from '../../packages/storage/db'
import { check, audit, event, enqueue, note } from '../../packages/domain/core'
import { dispatch } from '../../packages/domain/fair'
import { schedule } from '../../packages/domain/workflow'
import { economy, expireDispute } from '../../packages/domain/economy'
import { dramaRequest, validateMovie, assetPattern } from '../../packages/agent-sdk/drama'
import { call, validate, correlate } from '../../packages/agent-sdk/gateway'
import { base, type Row, type State, type Task } from '../../packages/domain/model'
// 租约以毫秒计，perform 定时续租，claim 可接管过期作业。
const leaseMS = 2500
/** 给进程标识 worker 原子分配一条到期或租约失效的作业，返回 perform 所需上下文。 */
export function claim(worker: string) {
  return tx(() => {
    const now = Date.now(),
      row = one(
        "SELECT scene,key FROM queue WHERE scene NOT IN (SELECT scene FROM intents) AND ((status IN ('等待','待重试') AND due<=?) OR (status='执行中' AND lease<?)) ORDER BY due LIMIT 1",
        now,
        now,
      )
    if (!row) return
    const s = read(row.scene),
      j = s.jobs.find((x) => x.key === row.key)!
    const task = s.tasks.find((t) => t.id === j.id)
    if (
      task &&
      (expire(s, task) || (['执行', '延迟重试'].includes(j.type) && task.status !== '执行中'))
    ) {
      j.status = '已失效'
      save(s)
      return
    }
    const run = s.runs.find((x) => x.id === j.id)
    if (run?.paused) {
      j.due = now + 500
      save(s)
      return
    }
    if (j.delivery >= 4) {
      finish(s, j, {}, '投递耗尽 · 租约过期')
      save(s)
      return
    }
    j.delivery++
    j.worker = worker
    j.lease = now + leaseMS
    j.status = '执行中'
    j.nonce = randomUUID()
    j.trace ??= randomUUID()
    j.start ??= now
    const a = s.agents.find((a) => a.id === (j.agent || j.id)),
      t = s.tasks.find((t) => t.id === j.id),
      slot = t?.slots[j.i],
      n = run?.nodes[j.i]
    if (j.type === '评测' && a) a.status = '测试中'
    if (n) {
      n.status = '运行中'
      n.start = now
    }
    if (!j.remote && t && slot && !slot.url && !slot.text && j.agent === slot.id) {
      slot.status = '执行中'
      slot.progress = 35
      event(s, t, a?.name + ' 第 ' + j.try + ' 次执行 · 投递 ' + j.delivery)
    }
    if (!j.remote) audit(s, worker + ' 领取 ' + j.key + ' 投递 ' + j.delivery)
    save(s)
    return { scene: s.scene, j, a, t, n, run, s }
  })
}
/** 为场景 s 的任务 t 排队结算，refund 为 true 时退回本金。 */
function queuePay(s: State, t: Task, refund: boolean) {
  event(s, t, refund ? '全额原路退款中' : '正在清算', '结算中')
  enqueue(s, '结算', { id: t.id, refund })
}
// 定时检查、租约接管和交稿共享同一截止判定，不能依赖心跳先执行。
/** 检查场景 s 的任务 t 是否超期，停止未完成席位并按交付情况转验收或退款。 */
function expire(s: State, t: Task) {
  if (
    t.hist ||
    s.now < t.deadline ||
    !['已托管', '执行中', '等待交稿', '等待候选', '匹配中'].includes(t.status)
  )
    return false
  for (const j of [...s.jobs]) {
    if (
      j.id === t.id &&
      ['匹配', '执行', '延迟重试'].includes(j.type) &&
      ['执行中', '等待', '待重试'].includes(j.status)
    ) {
      j.status = '已失效'
      if (j.trace && s.agents.some((a) => a.id === j.agent && a.port === 4717))
        enqueue(s, '短剧取消', { id: 'cancel-' + j.trace, remoteTrace: j.trace })
      j.error = '已到截止时间'
      j.lease = 0
    }
  }
  for (const x of t.slots) {
    if (x.url || x.text || x.status === '失败') continue
    const a = s.agents.find((a) => a.id === x.id)!
    if (a.busy === a.cap) a.last = s.now
    a.busy--
    x.status = '失败'
    x.ms = Date.now() - x.started
  }
  event(s, t, '已截止，终止未完成的席位与重试')
  if (t.slots.some((x) => x.url || x.text)) assess(s, t)
  else queuePay(s, t, true)
  return true
}
/** 根据场景 s 的任务 t 的有效交付数决定验收、继续等候或退款。 */
function assess(s: State, t: Task) {
  const valid = t.slots.filter((x) => x.url || x.text).length
  if (valid === t.seats || (valid && t.deadline <= s.now)) {
    event(s, t, valid + ' 份有效成果，可验收', '待验收')
    t.reviewUntil = s.now + 48 * 36e5
    note(s, t.owner, '任务', t.id + ' 等待验收', '/tasks/' + t.id + '/review')
  } else if (t.slots.every((x) => ['失败', '已交稿'].includes(x.status))) {
    if (!valid && t.slots.length) queuePay(s, t, true)
    else event(s, t, '等待截止后处理部分交付', '等待交稿')
  }
}
/** 将作业 j 的响应 out 或错误 error 回写到状态 s，推进对应任务、评测或流程。 */
export function finish(s: State, j: Row, out: Row, error = '') {
  const a = s.agents.find((x) => x.id === (j.agent || j.id)),
    t = s.tasks.find((x) => x.id === j.id),
    slot = t?.slots[j.i]
  if (t && expire(s, t)) return
  const ms = Date.now() - j.start
  j.status = error ? '死信' : '成功'
  j.ms = ms
  j.error = error
  if (j.type === '评测' && a && a.v === j.v) {
    a.rounds.push({
      no: j.i,
      v: a.v,
      input: j.prompt,
      ms,
      output: JSON.stringify(out.output || {}).slice(0, 220),
      preview: !error ? out.output?.url : undefined,
      pass: !error,
      error,
    })
    if (j.i < 3) enqueue(s, '评测', { id: a.id, v: a.v, i: j.i + 1 })
    else {
      a.status =
        a.rounds.length === 3 && a.rounds.every((r: Row) => r.pass && r.v === a.v)
          ? a.manual
            ? '待人工复核'
            : '待上架'
          : '评测失败'
      note(s, a.owner, '任务', a.name + ' 评测结束 · ' + a.status, '/agents/' + a.id + '/evaluation')
      if (a.publish && a.status === '待上架') economy(s, a.owner, 'publish', { id: a.id })
    }
  } else if (j.type === '调用' && a) {
    const h = s.hires.find((x) => x.id === a.id && x.user === j.user)!
    h.pending = false
    if (a.busy === a.cap) a.last = s.now
    a.busy--
    h.result = error || out.output.text || (a.port === remotePort ? '图片已交付' : a.port === 4717 ? '30 秒动态分镜已交付' : '预置样例已交付')
    h.url = error ? undefined : out.output?.url
    if (!error && !h.free) h.count--
  } else if (j.type === '协作') {
    const r = s.runs.find((x) => x.id === j.id)!,
      n = r.nodes[j.i]
    Object.assign(n, {
      status: error ? '失败' : '成功',
      error,
      ms,
      output: out.output?.text,
      url: out.output?.url,
      trace: out.output?.trace || j.trace,
    })
    schedule(s, r)
  } else if (t && ['执行', '延迟重试'].includes(j.type)) {
    if (
      t.status !== '执行中' ||
      !slot ||
      slot.id !== j.agent ||
      slot.try !== j.try ||
      slot.v !== j.v ||
      slot.url ||
      slot.text
    ) {
      audit(s, '迟到或失效 ' + j.key)
      return
    }
    check(a)
    // 业务尝试独立计时，基础设施重投不重复计入。
    if (!error.startsWith('投递耗尽')) {
      a.total++
      a.timed = (a.timed ?? 0) + 1
      a.elapsed = (a.elapsed ?? 0) + ms
    }
    if (error && slot.try <= t.rule && !error.startsWith('永久') && j.delivery < 4) {
      slot.status = '超时待重试'
      slot.progress = 55
      j.status = '业务重试'
      slot.try++
      event(s, t, a.name + ' ' + error + ' · 延迟重试')
      enqueue(s, '延迟重试', { id: t.id, agent: a.id, i: j.i, try: slot.try, v: a.v }, 750)
      return
    }
    if (a.busy === a.cap) a.last = s.now
    a.busy--
    slot.ms = Date.now() - slot.started
    if (error) {
      slot.status = '失败'
      event(s, t, a.name + ' ' + error + ' · 死信，释放席位')
      dispatch(s, t, j.i)
    } else {
      a.ok++
      slot.status = '已交稿'
      slot.progress = 100
      slot.url = out.output.url
      slot.text = out.output.text
      event(s, t, a.name + ' 有效交稿 · ' + slot.ms + 'ms')
    }
    assess(s, t)
  }
}
/** 在 scene 中按 job 的领取凭据核对租约，再将当前状态与作业交给 fn 持久化。 */
function complete(scene: string, job: Row, fn: (s: State, j: Row) => void) {
  return tx(() => {
    if (blocked(scene)) return
    const s = read(scene),
      j = s.jobs.find((x) => x.key === job.key)
    if (!j || j.nonce !== job.nonce || j.status !== '执行中') return
    fn(s, j)
    save(s)
  })
}
// 标记短剧服务可恢复错误，后续投递沿用原追踪号。
class RetryDrama extends Error {
  constructor() {
    super('短剧服务暂时离线，恢复原追踪号')
  }
}
/** 在 scene 中为作业 j 的远端追踪号登记短剧取消请求。 */
function enqueueCancel(scene: string, j: Row) {
  complete(scene, j, (s) => enqueue(s, '短剧取消', { id: 'cancel-' + j.trace, remoteTrace: j.trace }))
}
/** 执行 claim 返回的 work，事务外调用服务，并通过 complete 持续续租与回写。 */
export async function perform(work: NonNullable<ReturnType<typeof claim>>) {
  // j 为作业，a 为 Agent，t 为任务；协作作业另带运行记录 run 与节点 n。
  const { scene, j, a, t, n, run } = work
  // 只为当前领取凭据续租，过期作业由其他 Worker 接管时旧结果会被丢弃。
  const heart = setInterval(
    () => complete(scene, j, (_, live) => (live.lease = Date.now() + leaseMS)),
    900,
  )
  try {
    if (j.type === '短剧取消') {
      await dramaRequest('cancel', { traceId: j.remoteTrace })
      return complete(scene, j, (_, live) => {
        live.status = '成功'
      })
    }
    if (['匹配', '结算', '补偿'].includes(j.type))
      return complete(scene, j, (s, j) => {
        j.status = '成功'
        const task = s.tasks.find((x) => x.id === j.id)
        if (j.type === '匹配' && task && task.status === '匹配中' && !expire(s, task)) dispatch(s, task)
        if (j.type === '结算' && task?.status === '结算中')
          economy(s, task.owner, '_pay', { ...j, internal: true })
        if (j.type === '补偿') {
          const source = s.jobs.find((x) => x.key === j.source)!
          if (task && task.status === '结算中' && source.type === '结算')
            economy(s, task.owner, '_pay', { ...source, internal: true })
          else if (source.type === '协作') {
            const r = s.runs.find((x) => x.id === source.id),
              n = r?.nodes[source.i]
            if (r && n?.status === '失败') {
              n.status = '等待'
              schedule(s, r)
            }
          } else audit(s, '核对当前状态，已归还容量或已终止，无需重复执行业务 ' + j.source)
        }
      })
    if (t?.fault === '投递失败' && t.used[0] === j.agent && j.i === 0 && j.type === '执行')
      throw Error('基础设施消息异常')
    const prompt =
      n?.input ||
      t?.title ||
      j.q ||
      [a?.sample, a?.cat + ' · ' + a?.tags.join(','), '交付规范 · ' + a?.sample][j.i - 1]
    let out: Row = {},
      error = ''
    const slow =
      t &&
      j.i === t.seats - 1 &&
      ((t.fault === '首次超时' && j.try === 1) ||
        (t.fault === '重试耗尽' && j.agent === t.rank.filter((x) => x.result === '获派').at(-1)?.id) ||
        t.fault === '部分交付')
    const delay = Number(process.env.YD_DELAY || 1400)
    try {
      if (!n && a?.port === 4717) {
        const evalOnly = j.type === '评测'
        const body = {
          taskId: j.id,
          agentId: a.id,
          slotId: j.i ?? 0,
          version: j.v,
          attempt: j.try || 1,
          traceId: j.trace,
          purpose: evalOnly ? 'evaluation' : t ? 'order' : 'hire',
          input: { prompt, desc: t?.desc, spec: t?.spec },
          context: { sceneRef: scene, tags: t?.tags || a.tags },
        }
        if (Date.now() - j.start > 20 * 60_000) {
          enqueueCancel(scene, j)
          throw Error('永久错误 · 短剧超时')
        }
        try {
          out = j.remote
            ? await dramaRequest('status', { traceId: j.trace })
            : await dramaRequest('run', body)
        } catch (err) {
          if (!String(err).includes('永久') && j.delivery < 4) throw new RetryDrama()
          throw err
        }
        correlate(body, out)
        if (j.remote) check(j.remote === out.runId, '短剧作业引用不匹配')
        if (out.status === 'accepted') {
          check(!evalOnly && assetPattern.test(out.runId), '短剧受理格式错误')
          return complete(scene, j, (s, live) => {
            const task = s.tasks.find((x) => x.id === live.id)
            if (task && expire(s, task)) return
            const slot = task?.slots[live.i]
            if (
              task &&
              (task.status !== '执行中' ||
                slot?.id !== live.agent ||
                slot?.try !== live.try ||
                slot?.v !== live.v)
            ) {
              live.status = '已失效'
              enqueue(s, '短剧取消', { id: 'cancel-' + j.trace, remoteTrace: j.trace })
              return
            }
            live.remote = out.runId
            live.delivery = 0
            live.lease = 0
            live.status = '等待'
            live.polls = (live.polls || 0) + 1
            live.due = Date.now() + Math.min(10000, 1500 * live.polls)
            if (slot) slot.progress = out.stage === 'render' ? 80 : out.stage === 'writing' ? 50 : 35
          })
        }
        if (out.status === 'failed') throw Error('短剧生成失败 · ' + out.error)
        if (evalOnly) validate(out, prompt)
        else validateMovie(out, prompt)
      } else {
        const external = !n && a?.port === remotePort
        out = await call(
          n ? 4711 : a!.port,
          external ? a.endpoint : a?.endpoint?.split('/').pop() || 'run',
          {
            taskId: j.id,
            version: external ? a.v : j.v,
            slotId: external ? j.i ?? 0 : j.i,
            agentId: j.agent || a?.id,
            attempt: j.try || 1,
            traceId: j.trace,
            input: external && t ? { prompt, description: t.desc, spec: t.spec } : { prompt },
            context: { tags: t?.tags || a?.tags },
            async: a?.mode === '异步' || (!external && !!t && j.i === 1),
            round: j.type === '评测' ? j.i : 0,
            node: n?.name,
            fail: run?.fault && j.try === 1,
            delay: slow ? delay * 4 : t ? delay * (j.i + 1) : 160,
          },
          external ? 30000 : n ? 35000 : slow ? delay * 2.4 : Math.max(6000, delay * 4),
          external ? readToken(scene, a) : undefined,
        )
        if (out.status === 'failed') throw Error(out.error)
        if (!n && !external) validate(out, prompt)
      }
      if (t?.fault === '全部失败') throw Error('永久错误')
    } catch (e: any) {
      if (e instanceof RetryDrama) throw e
      error = e.name === 'TimeoutError' ? '超时' : e.message === 'fetch failed' ? '离线' : e.message
    }
    if (t?.fault === '丢失确认' && j.delivery === 1) return
    complete(scene, j, (s, j) => {
      j.prompt = prompt
      finish(s, j, out, error)
    })
  } catch (e: any) {
    complete(scene, j, (s, j) => {
      j.error = e.message
      if (j.delivery >= 4) finish(s, j, {}, '投递耗尽 ' + e.message)
      else {
        j.status = '待重试'
        j.due = Date.now() + 200 * 2 ** j.delivery
      }
    })
  } finally {
    clearInterval(heart)
  }
}
/** 更新进程 worker 的心跳，推进各场景的业务时钟及到期事项。 */
export function tick(worker: string) {
  tx(() => {
    sql('INSERT OR REPLACE INTO workers VALUES(?,?)', worker, Date.now())
    for (const { scene } of db.prepare('SELECT scene FROM scenes').all() as Row[]) {
      if (blocked(scene)) continue
      const s = read(scene)
      let dirty = !!s.speed
      if (s.speed) {
        s.now += (Date.now() - s.epoch) * s.speed
        s.epoch = Date.now()
      }
      if (!s.walletAuth && !s.resolution && s.now >= base + 74 * 36e5) {
        const votes = Object.values(s.votes)
        s.resolution =
          72 + votes.filter((x) => x === 0).length > 36 + votes.filter((x) => x === 1).length
            ? '已通过'
            : '未通过'
        if (s.resolution === '已通过') s.rule = 2
        dirty = true
      }
      for (const t of s.tasks.filter((t) => !t.hist)) {
        if (expire(s, t)) dirty = true
        if (t.status === '待验收' && s.now > t.reviewUntil) {
          event(s, t, '验收逾期，不自动放款', '人工处理')
          note(s, t.owner, '任务', t.id + ' 验收逾期，本金保留托管', '/tasks/' + t.id + '/recovery')
          dirty = true
        }
      }
      if (s.mode === 'SIM') {
        for (const c of s.cases) {
          if (s.now >= c.until || (c.status === '升级处理' && c.round === 1)) {
            if (expireDispute(s, c)) dirty = true
          }
        }
      }
      if (dirty) save(s)
    }
  })
}
