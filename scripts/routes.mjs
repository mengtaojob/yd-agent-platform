// 遍历验收路由，检查页面可访问性并生成证据截图。
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const base = 'http://127.0.0.1:' + (process.env.PORT || 3100)
const b = await chromium.launch({ channel: 'chrome', args: ['--disable-webgl'] }),
  ctx = await b.newContext({ viewport: { width: 1440, height: 900 } })
await ctx.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
let p = await ctx.newPage(),
  errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (e) => {
  if (e.type() === 'error') errors.push(e.text())
})
p.setDefaultTimeout(7000)
// t 为要精确匹配的页面文本。
const click = (t) => p.getByText(t, { exact: true }).first().click()
// url 为站内路径，导航后等页面就绪。
const visit = async (url) => {
  await p.goto(base + url)
  await p.waitForSelector('header')
  await p.waitForTimeout(140)
  if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
    errors.push('overflow ' + url + ' ' + p.viewportSize().width)
}
// n 为输出截图的基础文件名。
const snap = async (n) => p.screenshot({ path: 'docs/evidence/' + n + '.png', fullPage: true })
// op 为主 API 动作名，data 为 JSON 载荷。
const api = async (op, data) => {
  const r = await ctx.request.post(base + '/api/' + op, {
    data,
    headers: { 'idempotency-key': crypto.randomUUID() },
  })
  assert(r.ok(), op)
  return r.json()
}
try {
  await visit('/')
  await click('标签与价格')
  await p.getByLabel('必需标签（同时满足）').fill('IMAGE, fun')
  await p.getByLabel('单次价格上限').fill('5')
  const cards = await p.locator('article.agent h3').allTextContents()
  assert(
    cards.includes('DaliCraft') &&
      cards.includes('PolyArt') &&
      !cards.includes('ImiMagic') &&
      !cards.includes('PixelNote'),
  )
  await click('清空筛选')
  console.log('PASS §3.2 标签交集、价格上限和清空筛选')
  const upload = p.getByText('上传智能体', { exact: true }).first()
  await upload.focus()
  await p.keyboard.press('Enter')
  await p.getByLabel('智能体名称').waitFor()
  console.log('PASS 键盘进入上传表单')
  const access = p.getByLabel('接入方式')
  await access.selectOption('remote')
  const endpoint = p.getByLabel('API 地址', { exact: true })
  await endpoint.fill('https://agent.example.com/run')
  const credential = p.getByLabel('授权 Token', { exact: true })
  assert.equal(await credential.getAttribute('type'), 'password')
  await credential.fill('test-credential')
  await endpoint.fill('https://other.example.com/run')
  assert.equal(await credential.inputValue(), '')
  assert(await p.getByRole('button', { name: '测试连接' }).isDisabled())
  await access.selectOption('local')
  console.log('PASS 第三方表单切换、Token 遮挡、地址变更清空凭证')
  await p.getByLabel('智能体名称').fill('ClayBloom' + Date.now())
  await click('测试连接')
  await p.waitForSelector('pre')
  await click('提交三轮评测')
  await click('修复并复测')
  await click('确认上架')
  await p.getByText('暂停接单').waitFor()
  const evaluation = new URL(p.url()).pathname
  await visit('/workflows')
  const title = p.getByLabel('工作流标题')
  const fault = p.getByLabel('演练配音失败')
  await title.fill('周日社区短片')
  await fault.uncheck()
  const saved = p.waitForResponse((r) => r.url().endsWith('/api/draftFlow') && r.ok())
  await click('保存草稿')
  await saved
  await visit('/workflows')
  assert.equal(await title.inputValue(), '周日社区短片')
  assert.equal(await fault.isChecked(), false)
  await fault.check()
  await click('构造环路')
  const invalid = p.waitForResponse((r) => r.url().endsWith('/api/validate') && r.status() === 409)
  await click('校验')
  await invalid
  await p.getByText(/存在环路/).waitFor()
  const expected = errors.findIndex((x) => x.includes('409 (Conflict)'))
  if (expected >= 0) {
    console.log('环路校验返回预期 409')
    errors.splice(expected, 1)
  }
  await click('修复模板')
  await click('启动工作流')
  await click('重试此节点')
  await p.waitForSelector('video', { timeout: 40000 })
  await p.waitForFunction(() => {
    const v = document.querySelector('video')
    return v && v.readyState >= 2 && v.videoWidth > 0 && v.duration > 1
  })
  const media = await p.locator('video').evaluate(async (v) => {
    v.muted = true
    await v.play()
    await new Promise((resolve) => setTimeout(resolve, 500))
    v.pause()
    return {
      at: v.currentTime,
      subtitles: v.textTracks[0]?.cues?.length,
      audio: v.webkitAudioDecodedByteCount,
    }
  })
  assert(media.at > 0 && media.subtitles >= 2 && media.audio > 0, JSON.stringify(media))
  await p
    .getByText(/A2A 1.0/)
    .first()
    .waitFor()
  await p.getByText('合成 · 尝试 1').waitFor()
  await p.getByText('配音 · 尝试 2').waitFor()
  console.log('PASS T13 T20 草稿刷新、A2A、重试分支、短片播放、音频解码和字幕')
  const run = new URL(p.url()).pathname
  await snap('run')
  await visit('/tasks/new')
  await click('下一步，确认托管')
  await p.waitForURL('**/escrow')
  const escrow = new URL(p.url()).pathname
  const task = '/tasks/YD-1024/'
  const paths = [
    '/',
    '/agents/dali',
    '/workspace',
    '/agents/new',
    evaluation,
    '/tasks',
    '/tasks/new',
    escrow,
    ...['published', 'matching', 'live', 'review', 'receipt'].map((x) => task + x),
    '/wallet',
    '/bills',
    '/dao',
    '/dao/cases/DIS-1023',
    '/community',
    '/community/posts/cat',
    '/creators/neo',
    '/notifications',
    '/wallet/assets',
    '/wallet/rewards',
    task + 'strategy',
    '/tasks/YD-1023/dispute',
    '/workflows',
    run,
    task + 'recovery',
    '/ops/queue',
    '/office',
    '/office/tables/paper',
    '/office/private',
    '/me',
  ]
  for (const url of paths) {
    if (url === '/ops/queue') await api('switch', { who: 'ops' })
    await visit(url)
    const title = await p.locator('h1').first().innerText()
    console.log(url, title)
    if (url === '/ops/queue') await api('switch', { who: 'mint' })
    if (url.endsWith('/live')) {
      assert((await p.locator('body').innerText()).includes('等价列表'))
      await snap('fallback')
    }
    if (url === '/office') await snap('office')
  }
  for (const width of [1440, 1280, 768, 390]) {
    await p.setViewportSize({ width, height: 900 })
    for (const url of [
      '/',
      '/tasks/new',
      escrow,
      ...['published', 'matching', 'live', 'review', 'receipt'].map((x) => task + x),
    ]) {
      await visit(url)
      if (url === '/tasks/new') {
        await p.getByLabel('任务标题').fill('VeryLongTitle'.repeat(12))
        await p.waitForTimeout(60)
        assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      }
      if (url === '/' || url.endsWith('review') || (width === 390 && url.endsWith('matching')))
        await snap('width-' + width + '-' + (url === '/' ? 'home' : url.split('/').pop()))
    }
    console.log('主流程宽度', width)
  }
  await visit('/')
  await p.getByRole('searchbox').fill('DaliCraft')
  await click('查看详情')
  await p.goBack()
  await p.waitForSelector('.agent')
  assert.equal(await p.locator('.agent').count(), 1)
  await ctx.setOffline(true)
  await p.getByText(/与本机服务断开/).waitFor()
  await ctx.setOffline(false)
  await p.getByText(/与本机服务断开/).waitFor({ state: 'hidden' })
  console.log(
    '离线切换期间浏览器日志',
    errors.filter((x) => x.includes('ERR_INTERNET_DISCONNECTED')).length,
  )
  errors = errors.filter((x) => !x.includes('ERR_INTERNET_DISCONNECTED'))
  assert.deepEqual(errors, [])
  console.log('PASS', paths.length, 'routes + four widths + WebGL fallback + back + reconnect')
} catch (e) {
  console.log('failed', p.url(), errors, (await p.locator('body').innerText()).slice(-330))
  throw e
} finally {
  await b.close()
}
