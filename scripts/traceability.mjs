// 检查需求和证据之间的引用。业务行为由 npm test 及独立链测试验证。
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
// p 为需读取的 UTF-8 文件路径。
const read = (p) => readFileSync(p, 'utf8')
const files = readdirSync('docs')
  .filter((name) => /^\d\d-.*\.md$/.test(name))
  .map((name) => 'docs/' + name)
/** 按两位文档编号 n 定位并读取唯一的需求文档。 */
function doc(n) {
  const matches = files.filter((p) => p.startsWith('docs/' + String(n).padStart(2, '0') + '-'))
  assert.equal(matches.length, 1, '文档编号缺失或重复 ' + n)
  return read(matches[0])
}
const master = read('MASTER_PROMPT.md'),
  status = doc(15),
  report = doc(12),
  review = doc(16)
const suite = read('docs/evidence/suite.log')
/** 从文本 s 中按全局正则 pattern 提取每个匹配的首个捕获组。 */
function rows(s, pattern) {
  return [...s.matchAll(pattern)].map((m) => m[1])
}
/** 用 pattern 对照 from 和 to 的条目顺序与内容。title 用于报告，n 为预期条数。 */
function match(title, from, to, pattern, n) {
  const expected = rows(from, pattern)
  assert.equal(expected.length, n, title + ' 需求数变化，请复核')
  assert.equal(new Set(expected).size, n, title + ' 需求重复')
  assert.deepEqual(rows(to, pattern), expected, title + ' 编号、顺序或路径不一致')
  console.log('PASS', title, expected.length)
}
match('课堂条目', master, status, /^\|(C\d\d)\|/gm, 16)
match('入口与路由', master, status, /^\|([A-Z]{1,2}\|\/[^|\n]*)\|/gm, 33)
match('验收用例', master, report, /^\|(T\d\d)\|/gm, 25)
match(
  '附录 A 对照',
  master.split('## 附录 A')[1],
  review.split('## 附录 A')[1],
  /^\|(\d[^|\n]+)\|/gm,
  44,
)
const templates = rows(master, /^\|[A-Z]{1,2}\|(\/[^|\n]*)\|/gm)
const visits = rows(suite, /^(\/\S*)\s/gm)
// 一条日志只能对应一个入口，避免 /agents/new 同时被当成详情页。
assert.equal(visits.length, templates.length)
for (const template of templates.sort((a, b) => Number(a.includes(':')) - Number(b.includes(':')))) {
  const parts = template.split('/')
  const i = visits.findIndex((url) => {
    const actual = url.split('/')
    return (
      actual.length === parts.length &&
      parts.every((v, j) => (v.startsWith(':') ? actual[j].length > 0 : v === actual[j]))
    )
  })
  assert(i >= 0, '缺少浏览器路由记录 ' + template)
  visits.splice(i, 1)
}
assert.match(suite, /全部离线套件通过/)
const evm = read('docs/evidence/audit-evm.log')
assert.match(evm, /PASS 账户、金库、托管、奖励与 DAO 对平 [1-9]\d* 笔流水/)
assert.match(evm, /终态本金 [1-9]\d* 笔，补齐 0 笔/)
let diagrams = 0
for (let i = 1; i <= 15; i++) diagrams += doc(i).match(/^```mermaid/gm)?.length ?? 0
assert(diagrams >= 8, '架构图不完整')
for (const file of ['README.md', ...files]) {
  for (const href of rows(read(file), /\]\(([^)]+)\)/g)) {
    if (/^(https?:|#)/.test(href)) continue
    assert(existsSync(resolve(dirname(file), decodeURIComponent(href.split('#')[0]))), file + ' 缺少本地引用 ' + href)
  }
}
console.log('PASS 浏览器路径记录、离线与链测试日志、文档本地引用及', diagrams, '张图')
