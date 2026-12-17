import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { initial, check } from '../domain/core'
import type { State, Row } from '../domain/model'
mkdirSync('.local', { recursive: true })
export const chain = process.env.YD_MODE === 'EVM',
  file = '.local/' + (process.env.YD_DB || (chain ? 'evm' : 'sim')) + '.sqlite'
export const db = new DatabaseSync(file)
db.exec(readFileSync('packages/storage/001.sql', 'utf8'))
export const sql = (q: string, ...p: any[]) => db.prepare(q).run(...p)
export const one = (q: string, ...p: any[]) => db.prepare(q).get(...p) as Row | undefined
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
export function read(scene: string): State {
  const row = one('SELECT body FROM scenes WHERE scene=?', scene)
  if (row) return JSON.parse(row.body)
  const s = initial(scene)
  save(s)
  return s
}
export function blocked(scene: string) {
  return !!one('SELECT 1 FROM intents WHERE scene=?', scene)
}
// 场景聚合与可独立检索的队列、分录、事件在同一写锁内提交。网络调用放在事务外。
export function save(s: State) {
  s.rev++
  const scene = s.scene
  check(!blocked(scene), '正在等待链上确认')
  if (chain && s.moves.length) {
    sql('INSERT INTO intents VALUES(?,?,?)', scene, JSON.stringify(s), Date.now())
    return
  }
  s.moves = []
  sql(
    'INSERT INTO scenes VALUES(?,?,?) ON CONFLICT(scene) DO UPDATE SET rev=excluded.rev,body=excluded.body',
    scene,
    s.rev,
    JSON.stringify(s),
  )
  for (const j of s.jobs)
    sql(
      'INSERT OR REPLACE INTO queue VALUES(?,?,?,?,?,?)',
      scene,
      j.key,
      j.status,
      j.due,
      j.lease,
      JSON.stringify(j),
    )
  for (const r of s.ledger)
    sql(
      'INSERT OR IGNORE INTO journal VALUES(?,?,?,?,?,?,?)',
      scene,
      r.seq,
      r.from,
      r.to,
      r.coin,
      r.n,
      JSON.stringify(r),
    )
  for (const t of s.tasks)
    for (const [i, e] of t.events.entries())
      sql('INSERT OR IGNORE INTO events VALUES(?,?,?,?)', scene, t.id, i + 1, JSON.stringify(e))
}
export function reset(scene: string) {
  check(!chain && !blocked(scene))
  for (const table of ['queue', 'journal', 'events'])
    sql('DELETE FROM ' + table + ' WHERE scene=?', scene)
  const s = initial(scene)
  s.rev = read(scene).rev
  save(s)
  return s
}
