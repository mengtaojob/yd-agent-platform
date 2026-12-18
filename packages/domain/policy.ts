import type { Row } from './model'
import { check } from './model'

export const defaults = {
  wait: 40,
  load: 30,
  history: 20,
  bonus: 10,
  minutes: 60,
  rounds: 20,
  newDays: 7,
  newOrders: 5,
}
export type Policy = typeof defaults & { version: number }
export const labels: Record<keyof typeof defaults, string> = {
  wait: '等待分',
  load: '余量分',
  history: '历史分',
  bonus: '新手分',
  minutes: '等待封顶分钟',
  rounds: '连续候补轮数',
  newDays: '新手天数',
  newOrders: '新手完成上限',
}
export const baseline: Policy = { ...defaults, version: 1 }
export function configure(previous: Policy, input: Row) {
  check(input?.version === previous.version, '评分规则已更新，请刷新后再修改')
  const next = { ...previous }
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    const n = input[key]
    const weight = ['wait', 'load', 'history', 'bonus'].includes(key)
    check(
      Number.isSafeInteger(n) && n >= (weight ? 0 : 1) && n <= (weight ? 100 : 10000),
      labels[key] + ' 数值无效',
    )
    next[key] = n
  }
  check(next.wait + next.load + next.history + next.bonus === 100, '四项权重合计须为 100')
  return { ...next, version: previous.version + 1 }
}
