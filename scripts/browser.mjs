// 浏览器回归脚本，驱动演示任务并保存关键步骤截图。
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const origin = 'http://127.0.0.1:' + (process.env.PORT || 3100),
  evm = process.env.YD_MODE === 'EVM',
  mode = evm ? 'evm' : 'sim'
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] }),
  p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (e) => {
  if (e.type() === 'error') errors.push(e.text())
})
p.setDefaultTimeout(14000)
// text 为页面上要精确匹配的可见文本。
const click = async (text) => p.getByText(text, { exact: true }).first().click()
// name 为截图文件名，不含扩展名。
const snap = async (name) => {
  await p.waitForTimeout(220)
  await p.screenshot({ path: 'docs/evidence/' + mode + '-' + name + '.png', fullPage: true })
}
// 用浏览器当前 Cookie 读取主 API 快照。
const state = async () => (await (await p.request.get(origin + '/api/state')).json()).state
try {
  await p.goto(origin)
  await p.waitForSelector('.agent')
  assert.equal((await state()).mode, evm ? 'EVM' : 'SIM')
  await p.keyboard.press('Tab')
  assert(await p.locator(':focus').count())
  await snap('home')
  await click('发布任务')
  await p.getByLabel('启用模拟金库策略').check()
  for (const t of [
    '下一步，确认托管',
    '授权 MockUSDC',
    '取消',
    '授权 MockUSDC',
    '确认',
    '确认托管并发布',
    '确认',
    '查看派单进度',
  ]) {
    if (t === '取消') {
      await p.locator('dialog').waitFor()
      await p.keyboard.press('Escape')
      await p.locator('dialog').waitFor({ state: 'detached' })
      assert.equal((await p.locator(':focus').innerText()).trim(), '授权 MockUSDC')
      console.log('PASS Esc 取消确认并返回原按钮')
    } else await click(t)
  }
  await p.locator('tbody tr').first().waitFor()
  await snap('matching')
  await click('进入 3D 调度中心')
  await p.waitForSelector('canvas', { timeout: 4000 }).catch(() => {})
  await snap('live')
  const active = (await state()).tasks[0]
  await p.context().setOffline(true)
  await p.getByText(/与本机服务断开/).waitFor()
  const resume = p.waitForResponse(
    (r) => r.ok() && r.url().endsWith('/api/state') && !!r.request().headers()['x-yd-events'],
  )
  await p.context().setOffline(false)
  const delta = (await (await resume).json()).state.tasks.find((x) => x.id === active.id)
  assert(delta.eventCursor)
  const from = Number(delta.eventCursor.split('/')[3])
  assert(from > 0 && delta.events.every((e, i) => e.seq === from + i + 1))
  console.log('PASS T25 浏览器重连从第', from, '条事件后续传')
  await p.getByText(/与本机服务断开/).waitFor({ state: 'hidden' })
  for (let i = errors.length - 1; i >= 0; i--)
    if (errors[i].includes('ERR_INTERNET_DISCONNECTED')) errors.splice(i, 1)
  const restored = (await state()).tasks[0]
  assert.equal(active.id, restored.id)
  assert.deepEqual(restored.events.slice(0, active.events.length), active.events)
  console.log('PASS T25 调度断线重连，原事件前缀保持一致')
  await p.reload()
  await p.waitForSelector('.space, .well')
  await p.getByRole('link', { name: '作品对比', exact: true }).first().click()
  await snap('review')
  const cards = p.locator('article')
  await cards.nth(0).getByText('选为最终作品').click()
  await cards.nth(1).getByText('选为最终作品').click()
  const intent = (await state()).tasks[0]
  assert(!intent.receipt && !intent.winner)
  assert.equal(intent.status, '待验收')
  await click('确认验收')
  await click('确认')
  await p.getByText('查看结算回执', { exact: true }).click()
  await p.waitForSelector('.winner')
  await snap('receipt')
  const t = (await state()).tasks[0]
  assert(t.receipt && t.winner)
  if (evm) {
    assert.match(t.receipt, /^0x[a-f0-9]{64}$/)
    assert((await (await p.request.get(origin + '/api/tx?hash=' + t.receipt)).json()).events.length)
  }
  console.log(mode, t.id, t.winner, t.receipt)
  assert.equal(t.winner, t.slots[1].id)
  await p.getByLabel('交付评分').selectOption('4')
  await p.getByLabel('满意度').selectOption('满意')
  await p.getByPlaceholder('评价交付体验').fill('画面符合要求')
  await click('提交评价')
  await p.getByText('4 星 · 满意 · 画面符合要求', { exact: true }).waitFor()
  assert.equal((await state()).tasks[0].review.agent, t.winner)
  console.log('PASS §3.3 入选席位、评分、满意度与文字评价一致')
  await click('前往账单核对')
  await p.getByRole('searchbox').fill(t.id)
  await p.getByText('托管转出 50 USDC', { exact: true }).waitFor()
  assert.equal(await p.getByText('−50 USDC', { exact: true }).count(), 1)
  await snap('bill')
  await p.goBack()
  await click('查看 YD 激励')
  await p.getByText('领取', { exact: true }).first().click()
  await click('确认')
  await p.getByText('已到账', { exact: true }).first().waitFor()
  console.log('PASS 选择、托管、刷新、对比、验收、回执及奖励', JSON.stringify(errors))
  assert.equal(errors.length, 0)
} catch (e) {
  console.log('失败页面', p.url(), (await p.locator('body').innerText()).slice(-520))
  throw e
} finally {
  await browser.close()
}
