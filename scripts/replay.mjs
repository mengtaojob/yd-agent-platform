// 金额、收付双方和链顺序只取自 Applied。场景提供哈希对应的业务编号和演示时间。
import assert from 'node:assert/strict'
import { client, deployment, guard, hash, logs } from './chain.mjs'
import { tx, read, one, sql, blocked } from '../packages/storage/db.ts'
await guard()
const scene = '本机链'
assert(one('SELECT 1 FROM scenes WHERE scene=?', scene) && !blocked(scene), '请在部署并确认交易后重放')
const s = tx(() => read(scene))
const accounts = new Map(Object.entries(deployment().accounts).map(([k, v]) => [v.toLowerCase(), k]))
const keys = new Map(
  [
    ...s.tasks.map((t) => t.id),
    ...s.rewards.map((r) => r.key),
    ...s.ledger.filter((r) => ['Agent 推广', 'YD 转账'].includes(r.kind)).map((r) => r.id),
  ].map((k) => [hash(k), k]),
)
const owners = new Map(),
  rows = [],
  paid = new Set()
for (const log of await logs()) {
  const { kind, account, amount, extra } = log.args
  if (![1, 4, 7, 8, 9, 10, 11, 12].includes(kind)) continue
  const who = accounts.get(account.toLowerCase())
  const id = kind === 9 ? s.ledger.find((r) => r.tx === log.transactionHash)?.id : keys.get(log.args.id)
  assert(who && id, '未知账户或业务号')
  /** 从链上事件构建流水。from/to 为账户 ID，label 为类型，n 为最小单位金额，coin 为币种。 */
  function line(from, to, label, n = amount, coin = 'USDC') {
    const seq = rows.length + 1
    rows.push({
      seq,
      id,
      from,
      to,
      coin,
      kind: label,
      n: Number(n),
      block: Number(log.blockNumber),
      tx: log.transactionHash,
      at: s.ledger[seq - 1]?.at,
    })
  }
  switch (kind) {
    case 1:
      assert(!owners.has(id))
      owners.set(id, who)
      line(who, id, '托管')
      break
    case 4:
      assert.equal(who, owners.get(id))
      line(who, 'dao', '争议费', amount, 'YD')
      break
    case 7:
    case 8:
      assert(owners.has(id) && !paid.has(id))
      paid.add(id)
      if (extra) line('vault', owners.get(id), '策略收益', extra)
      line(id, who, kind === 7 ? '放款' : '退款')
      break
    case 9: {
      const { from } = await client.getTransaction({ hash: log.transactionHash })
      line(accounts.get(from.toLowerCase()), who, '雇佣')
      break
    }
    case 10:
      line(amount === 1n ? 'dao' : 'pool', who, '领取', amount, 'YD')
      break
    case 11:
      line(who, 'pool', 'Agent 推广', amount, 'YD')
      break
    case 12: {
      const { from } = await client.getTransaction({ hash: log.transactionHash })
      line(accounts.get(from.toLowerCase()), who, 'YD 转账', amount, 'YD')
      break
    }
  }
}
// 一处不一致即终止，保留原始证据。只在整批核对通过时补齐缺行。
assert.deepEqual(rows, s.ledger)
tx(() => {
  assert(!blocked(scene) && read(scene).rev === s.rev, '场景已更新，请暂停写入后重试')
  let restored = 0
  for (const r of rows) {
    restored += Number(
      sql(
        'INSERT OR IGNORE INTO journal VALUES(?,?,?,?,?,?,?)',
        scene,
        r.seq,
        r.from,
        r.to,
        r.coin,
        r.n,
        JSON.stringify(r),
      ).changes,
    )
    const saved = one('SELECT * FROM journal WHERE scene=? AND seq=?', scene, r.seq)
    assert.deepEqual(JSON.parse(saved.payload), r)
    assert.deepEqual([saved.source, saved.target, saved.coin, saved.amount], [r.from, r.to, r.coin, r.n])
  }
  assert.equal(one('SELECT count(*) n FROM journal WHERE scene=?', scene).n, rows.length)
  console.log('PASS 链事件重建', rows.length, '笔，终态本金', paid.size, '笔，补齐', restored, '笔')
})
