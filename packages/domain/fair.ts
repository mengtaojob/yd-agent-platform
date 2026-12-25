import { baseline, type Policy } from './policy'
import type { Agent, Task, State, Row } from './model'
import { event, enqueue } from './core'
// 等待时间只在可接单区间累加，恢复空位时重新起算。
/** 按规则 policy 计算 Agent a 的分项得分，now 为业务时钟的毫秒时间戳。 */
export function score(a: Agent, now: number, policy: Policy = baseline) {
  const wait = policy.wait * Math.min(1, Math.max(0, (now - a.last) / (policy.minutes * 60000))),
    load = (policy.load * (a.cap - a.busy)) / a.cap,
    history = (policy.history * (a.ok + 4)) / (a.total + 5),
    bonus =
      now - (a.firstListed ?? a.born) < policy.newDays * 864e5 && a.ok < policy.newOrders
        ? policy.bonus
        : 0
  return { wait, load, history, bonus, score: wait + load + history + bonus }
}
/** 按任务 t 的固定规则版本给场景 s 的 Agent 排序，同时保留剔除原因。 */
export function rank(s: State, t: Task) {
  const policy: Policy = t.policy ?? baseline
  const rows: Row[] = s.agents
    .map((a) => {
      const missing = t.tags.filter((x) => !a.tags.includes(x))
      const reason =
        a.status !== '已上架'
          ? a.status
          : !a.auto
            ? '关闭接单'
            : a.owner === t.owner
              ? '本人回避'
              : missing.length
                ? '缺 ' + missing.join(',')
                : a.busy >= a.cap
                  ? '无余量'
                  : t.used?.includes(a.id)
                    ? '已参与'
                    : (t.fault === '无候选' && !t.restored) ||
                        (t.fault === '部分交付' && t.used?.length >= t.seats)
                      ? '演练服务离线'
                      : ''
      return {
        id: a.id,
        name: a.name,
        v: a.v,
        owner: a.owner,
        recent: (a.received ?? []).filter((at: number) => at > s.now - 864e5).length,
        latency: a.timed ? Math.round(a.elapsed / a.timed) : null,
        reputation: s.users.find((u) => u.id === a.owner)?.rep ?? 100,

        tags: a.tags.join(', '),
        free: a.cap - a.busy + '/' + a.cap,
        last: a.last,
        seq: a.seq,
        miss: a.miss,
        reason,
        total: a.total,
        ok: a.ok,
        ...(reason ? {} : score(a, s.now, policy)),
        result: reason ? '剔除' : '候补',
      }
    })
    .sort(
      (a, b) =>
        (b.score ?? -1) - (a.score ?? -1) ||
        a.last - b.last ||
        a.seq - b.seq ||
        a.id.localeCompare(b.id),
    )
  const starved = rows
    .filter((r) => !r.reason && r.miss >= policy.rounds)
    .sort((a, b) => b.miss - a.miss)[0]
  if (starved) {
    starved.note = '防饥饿优先席'
    rows.splice(rows.indexOf(starved), 1)
    rows.unshift(starved)
  }
  return rows
}
/** 为 s 中的任务 t 分配席位并入队。replace 为需接替的席位下标，省略时执行首次分配。 */
export function dispatch(s: State, t: Task, replace?: number) {
  let rows = rank(s, t),
    picked = 0
  for (const row of rows.filter((r) => !r.reason)) {
    const a = s.agents.find((a) => a.id === row.id)!
    if (picked >= (replace == null ? t.seats : 1)) {
      a.miss++
      row.note = '分数候补 · 连续等待 ' + a.miss + ' 轮'
      continue
    }
    a.received = [...(a.received ?? []).filter((at: number) => at > s.now - 864e5), s.now]
    a.busy++
    a.seq = ++s.seq
    a.last = s.now
    a.miss = 0
    row.result = '获派'
    picked++
    const i = replace ?? t.slots.length
    t.used ??= []
    t.used.push(a.id)
    t.slots[i] = {
      id: a.id,
      name: a.name,
      owner: a.owner,
      status: '已分配',
      try: 1,
      at: s.now,
      progress: 5,
      v: a.v,
      started: Date.now(),
    }
    enqueue(s, '执行', { id: t.id, agent: a.id, i, try: 1, v: a.v })
    event(s, t, (replace != null ? '候补接替' : '派单') + ' #' + (i + 1) + ' ' + a.name, '执行中')
  }
  if (replace == null) {
    t.rank = rows
    if (!picked) event(s, t, '暂无合格候选，可等待、重匹配或退款', '等待候选')
  } else {
    t.replacements ??= []
    t.replacements.push(rows)
  }
  return picked
}
