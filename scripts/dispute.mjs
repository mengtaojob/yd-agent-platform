// 通过浏览器验证开案、投票和裁决后结算，并记录关键截图。
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const base = 'http://127.0.0.1:' + (process.env.PORT || 3100)
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.setDefaultTimeout(14000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  // name 为要定位的按钮可访问名称。
  const button = (name) => p.getByRole('button', { name, exact: true })
  // 点击可访问名称恰为 name 的按钮。
  const click = (name) => button(name).click()
  const state = async () => (await (await p.request.get(base + '/api/state')).json()).state
  const before = await state()
  await p.goto(base + '/tasks/new')
  await click('载入品牌图标示例 · 30 USDC')
  for (const name of ['下一步，确认托管', '授权 MockUSDC', '确认', '确认托管并发布', '确认'])
    await click(name)
  await p.getByText('查看派单进度', { exact: true }).click()
  await p.getByRole('link', { name: '作品对比', exact: true }).first().click()
  await click('选为最终作品')
  await click('发起争议')
  await p.getByPlaceholder('争议理由').fill('未按清单提供可编辑源文件')
  await p.getByPlaceholder('交付证据与核验说明').fill('已核对交付物，只有 PNG，缺少 SVG。')
  await click('提交争议')
  await click('确认')
  await p.getByText('当事人须回避或不在快照内').waitFor()
  const opened = await state(),
    t = opened.tasks[0]
  assert.equal(t.status, '争议冻结')
  assert.equal(t.amount, 30000000)
  assert.equal(t.slots[0].id, 'pixel')
  assert.equal(opened.dao, before.dao + 5)
  assert(await button('退款给发布者').isDisabled())
  // name 对应证据截图的文件名。
  const snap = async (name) =>
    p.screenshot({
      path: 'docs/evidence/' + before.mode.toLowerCase() + '-' + name + '.png',
      fullPage: true,
    })
  await snap('frozen')
  for (const who of ['j1', 'j2', 'j3']) {
    await p.getByLabel('切换仲裁身份').selectOption(who)
    await click('退款给发布者')
    const voted = p.waitForResponse((r) => r.url().endsWith('/api/judge'))
    await click('确认')
    assert((await voted).ok())

    await p.waitForFunction(
      () =>
        document.querySelector('select') &&
        [...document.querySelectorAll('button')].find((b) => b.textContent === '退款给发布者')?.disabled,
    )
  }
  await p.getByText('裁决执行回执').waitFor()
  await p.getByLabel('切换仲裁身份').selectOption('mint')
  await p.getByText('当事人须回避或不在快照内').waitFor()
  await p.getByText('裁决执行回执').click()
  await p.getByText('本金已全额退回').waitFor()
  await snap('refund')
  const after = await state(),
    ledger = after.ledger.filter((r) => r.id === t.id)
  assert.equal(after.tasks[0].status, '已退款')
  assert.equal(ledger.filter((r) => r.kind === '退款').length, 1)
  assert.equal(
    ledger
      .filter((r) => r.coin === 'USDC')
      .reduce((sum, r) => sum + (r.to === 'mint' ? 1 : -1) * r.n, 0),
    0,
  )
  assert.equal(ledger.filter((r) => r.kind === '争议费').length, 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS 30 USDC 品牌图标、独立开案、5 YD 入池、三人裁决、唯一退款',
    before.mode,
    t.id,
    t.caseId,
    after.tasks[0].receipt,
  )
} catch (e) {
  console.log((await browser.contexts()[0].pages()[0].locator('body').innerText()).slice(-450))
  throw e
} finally {
  await browser.close()
}
