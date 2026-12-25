// 验证本机链启动校验能识别业务数据库缺失。
// 在已部署的本机链上模拟切错应用数据库。只读取合约，不向链发送交易。
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { strict as assert } from 'node:assert'
const name = 'missing-' + randomUUID()
const { stderr, status } = spawnSync(
  process.execPath,
  ['--import', 'tsx', 'scripts/chain.mjs', 'verify'],
  { encoding: 'utf8', env: { ...process.env, YD_MODE: 'EVM', YD_DB: name } },
)
assert.notEqual(status, 0)
assert.match(stderr, /缺少本机链部署或业务数据/)
const db = new DatabaseSync('.local/' + name + '.sqlite', { readOnly: true })
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM scenes').get().n, 0)
db.close()
console.log('PASS T21 数据库缺少原链业务状态时校验失败，未创建新场景')
