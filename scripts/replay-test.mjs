// 对测试数据库副本执行两遍链上回放，验证补齐缺行和重复执行幂等性。
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { db } from '../packages/storage/db.ts'
const name = 'replay-' + randomUUID()
const file = '.local/' + name + '.sqlite'
// 只在新建的测试副本中制造缺行，原账单不参与删除。
db.exec("VACUUM INTO '" + file + "'")
const copy = new DatabaseSync(file)
const count = copy.prepare('DELETE FROM journal').run().changes
assert(count > 0, '请先运行合约测试生成流水')
copy.close()
for (const expected of [count, 0]) {
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/replay.mjs'], {
    encoding: 'utf8',
    env: { ...process.env, YD_DB: name },
  })
  assert(output.includes('补齐 ' + expected + ' 笔'))
  console.log(output.trim())
}
