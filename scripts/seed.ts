import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { bj } from '../packages/domain/model'
import { initial } from '../packages/domain/core'
Object.assign(process.env, { YD_MODE: 'SIM', YD_DB: 'archive-' + randomUUID() })
const { save, read, one, tx, upgradeArchive } = await import('../packages/storage/db')
const s = initial('快照')
const [, cat, icon] = s.tasks
assert.equal(s.tasks.filter((x) => x.public).length, 6)
assert.equal(s.tasks.filter((x) => x.desc.includes('橘色小猫')).length, 1)
assert.deepEqual(
  cat.events.map((e) => bj(e.at).slice(11)),
  ['13:58:10', '14:02:00', '14:02:31', '14:06:22'],
)
assert.equal(bj(cat.deadline), '2026-12-20 18:00:00')
assert(icon.created < icon.events[1].at)
assert.equal(s.ledger[2].tx, cat.receipt)
delete s.archiveVersion
s.ledger[2].tx = cat.lockId
cat.events = []
s.tasks.unshift({ ...cat, id: 'YD-1031', hist: false, title: '个人任务' })
s.users[0].growth = 99
tx(() => save(s))
upgradeArchive()
const result = read('快照')
assert.equal(result.tasks[0].title, '个人任务')
assert.equal(result.users[0].growth, 99)
assert.equal(result.tasks[2].events.length, 4)
assert.equal(JSON.parse(one('SELECT payload FROM journal WHERE seq=3')!.payload).tx, cat.receipt)
upgradeArchive()
assert.deepEqual(read('快照'), result)
console.log('PASS §3.1 六条公共任务、历史时间与回执、快照升级幂等且保留新增业务')
