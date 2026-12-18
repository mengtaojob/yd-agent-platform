import type { State } from './model'

// 仅为当前任务省略客户端已持有的不可变前缀。其余账户和席位数据始终以服务端新读数为准。
export function cursor(state: State | undefined, id: string) {
  const events = state?.tasks.find((t) => t.id === id)?.events
  const last = events?.at(-1)
  if (!state || !last?.trace || !events || last.seq !== events.length) return ''
  return [state.me, state.generation, id, last.seq, last.trace].join('/')
}
export function trimEvents(state: State, value: unknown) {
  if (typeof value !== 'string' || value.length > 200) return
  const [me, generation, id, after, trace] = value.split('/')
  if (me !== state.me || generation !== state.generation || !trace) return
  const t = state.tasks.find((t) => t.id === id),
    seq = Number(after)
  if (
    !t ||
    !Number.isSafeInteger(seq) ||
    seq < 1 ||
    t.events[seq - 1]?.trace !== trace ||
    t.events[seq - 1].seq !== seq
  )
    return
  t.eventCursor = value
  t.events = t.events.slice(seq)
}
export function restoreEvents(state: State, previous?: State) {
  for (const t of state.tasks) {
    if (!t.eventCursor) continue
    const old = previous?.tasks.find((x) => x.id === t.id)
    if (
      !old ||
      !previous ||
      previous.me !== state.me ||
      previous.generation !== state.generation ||
      cursor(previous, t.id) !== t.eventCursor ||
      t.events.some((e, i) => e.seq !== old.events.length + i + 1)
    )
      return false
    t.events = old.events.concat(t.events)
    delete t.eventCursor
  }
  return true
}
