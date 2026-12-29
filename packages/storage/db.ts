import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { initial, check } from '../domain/core'
import type { State, Row } from '../domain/model'
import { walletMode } from './platform-mode'
const directory = walletMode ? '.local/platform' : '.local'
mkdirSync(directory, { recursive: true })
// chain 标记本地 EVM 模式，file 是按环境和模式选出的 SQLite 路径。
export const chain = process.env.YD_MODE === 'EVM',
  file = directory + '/' + (process.env.YD_DB || (chain ? 'evm' : 'sim')) + '.sqlite'
if (walletMode && chain) throw Error('本机 EVM 请使用独立演示模式。')
if (walletMode && !/^[a-zA-Z0-9_-]+$/.test(process.env.YD_DB || 'sim')) throw Error('YD_DB 无效。')
export const db = new DatabaseSync(file)
db.exec(readFileSync('packages/storage/001.sql', 'utf8'))
db.exec(readFileSync('packages/storage/wallet.sql', 'utf8'))
// 从 SQLite 读取已应用的迁移版本，决定是否启用钱包账户及链上任务表。
const schemaVersion = () => Number(db.prepare('PRAGMA user_version').get()?.user_version)
if (walletMode && schemaVersion() < 3) {
  db.exec(readFileSync('packages/storage/platform-auth.sql', 'utf8'))
}
if (walletMode && schemaVersion() < 4) {
  db.exec(readFileSync('packages/storage/platform-tasks.sql', 'utf8'))
}
if (!walletMode && schemaVersion() < 2) db.exec('PRAGMA user_version=2')
/** 执行写语句 q，p 按占位符顺序绑定。 */
export const sql = (q: string, ...p: any[]) => db.prepare(q).run(...p)
/** 查询单行，q 为 SQL，p 为按顺序绑定的参数。无结果时返回 undefined。 */
export const one = (q: string, ...p: any[]) => db.prepare(q).get(...p) as Row | undefined
/** 在 SQLite 写锁内执行同步回调 fn，成功提交并返回结果，抛错时回滚。 */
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
/** 按场景名 scene 读取聚合快照，首次读取时初始化并保存。 */
export function read(scene: string): State {
  const row = one('SELECT body FROM scenes WHERE scene=?', scene)
  if (row) return JSON.parse(row.body)
  const s = initial(scene)
  save(s)
  return s
}
/** 检查场景 scene 是否有待确认的链上意图，以协调 API、Worker 与链上脚本。 */
export function blocked(scene: string) {
  return !!one('SELECT 1 FROM intents WHERE scene=?', scene)
}
// 场景聚合与可独立检索的队列、分录、事件在同一写锁内提交。网络调用放在事务外。
/** 保存场景状态 s。EVM 有链上动作时先写 intents，由链上脚本确认后重放保存。 */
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
/** 按场景名 scene 重建演示状态，同时清理索引表并沿用修订号序列。 */
export function reset(scene: string) {
  check(!chain && !blocked(scene))
  for (const table of ['queue', 'journal', 'events', 'agent_credentials'])
    sql('DELETE FROM ' + table + ' WHERE scene=?', scene)
  const s = initial(scene)
  s.rev = read(scene).rev
  save(s)
  return s
}

// 仅升级只读样本，保留已有会话、用户任务、账户、评测和命令去重记录。
export function upgradeArchive() {
  if (chain || walletMode) return
  tx(() => {
    const row = one("SELECT body FROM scenes WHERE scene='快照'")
    if (!row) return
    const s: State = JSON.parse(row.body)
    if (s.archiveVersion >= 2) return
    const ref = initial('快照')
    const ids = new Set(s.tasks.filter((t) => t.hist).map((t) => t.id))
    s.tasks = s.tasks.map((t) => {
      const original = t.hist && ref.tasks.find((x) => x.id === t.id)
      if (!original) return t
      sql('DELETE FROM events WHERE scene=? AND task=?', s.scene, t.id)
      return original
    })
    for (const r of ref.ledger) {
      const old = s.ledger.find((x) => x.seq === r.seq && x.id === r.id && x.kind === r.kind)
      if (!old || !ids.has(r.id)) continue
      Object.assign(old, { at: r.at, tx: r.tx })
      sql('UPDATE journal SET payload=? WHERE scene=? AND seq=?', JSON.stringify(old), s.scene, old.seq)
    }
    s.archiveVersion = 2
    save(s)
  })
}
upgradeArchive()
