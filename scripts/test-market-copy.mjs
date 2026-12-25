// 验证市场发起的 1 YD 文案订单、生成回退、历史记录及链上结算。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import {
  createWalletClient,
  createPublicClient,
  http,
  parseAbi,
  hexToString,
  erc20Abi,
  getAddress,
} from 'viem'
import { sepolia } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'

// --retry 需配合独立演练服务的首次模型故障注入（scripts/fail-first-copy.cjs）。
const retry = process.argv.includes('--retry')
// --history 复用同一独立演练链上前两轮（--retry 和默认模式）的交付记录。
const history = process.argv.includes('--history')
const cfg = sepoliaConfig()
assert(cfg.rehearsal && process.env.YD_ISOLATED === 'yes', '仅允许独立 Anvil 演练')
const transport = http(cfg.rpcUrl)
const rpc = createPublicClient({ transport, chain: sepolia, cacheTime: 0 })
assert.equal(await rpc.getChainId(), sepolia.id)
assert.match(await rpc.request({ method: 'web3_clientVersion' }), /anvil/i)
const account = privateKeyToAccount(process.env.YD_SEPOLIA_PRIVATE_KEY)
const wallet = createWalletClient({ transport, chain: sepolia, account })
const { taskEscrow, yd, deployer, rehearsal } = JSON.parse(readFileSync(cfg.deploymentFile))
assert(rehearsal && account.address === deployer)
const author = getAddress(process.env.YD_COPY_AUTHOR)
const origin = 'http://127.0.0.1:' + Number(process.env.PORT || 3295)
// 读取委托相关地址的 YD 余额，用于核对本金去向。
const balances = () =>
  Promise.all(
    [deployer, author, taskEscrow].map((address) =>
      rpc.readContract({ address: yd, abi: erc20Abi, functionName: 'balanceOf', args: [address] }),
    ),
  )
const [start, earned, locked] = await balances()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(20000)
  await page.exposeFunction('testWallet', async ({ method, params }) => {
    if (['eth_accounts', 'eth_requestAccounts'].includes(method)) return [account.address]
    if (method === 'personal_sign') {
      const message = hexToString(params[0])
      assert(message.includes(origin + '/tasks?agent=copy'))
      return account.signMessage({ message })
    }
    if (method === 'eth_sendTransaction') {
      const { to, data } = params[0]
      assert([yd, taskEscrow].includes(getAddress(to)))
      return wallet.sendTransaction({ to, data })
    }
    assert.match(method, /^eth_(chainId|call|get\w+|blockNumber)$/)
    return rpc.request({ method, params })
  })
  await page.addInitScript(() => {
    window.ethereum = { request: window.testWallet }
  })
  // 按语义角色 role 和精确名称 name 点击控件。
  const click = (name, role = 'button') => page.getByRole(role, { name, exact: true }).click()
  await page.goto(origin)
  await click('文案')
  await click('下单写文案 · 1 YD', 'link')
  await page.getByRole('heading', { name: '我的 YD 文案任务' }).waitFor()
  await click('签名登录')
  await page.getByLabel('文案需求').fill('给社区面包店写一段清晨出炉的海报文案，不虚构优惠。')
  if (retry) await page.getByLabel('验收期限').fill('1')
  await click('用 1 YD 下单托管')
  // state 为 1 YD 订单卡片预期显示的状态文本。
  const status = (state) => page.getByText('1 YD · ' + state, { exact: true }).waitFor()
  await status('托管中')
  assert.deepEqual(await balances(), [start - 1n, earned, locked + 1n])
  const nonce = await rpc.getTransactionCount({ address: deployer })
  if (retry) {
    await page.getByText(/本地模型执行失败/).waitFor()
    assert(await page.getByRole('button', { name: '验收并付款' }).isDisabled())
    await click('重试交付')
  }
  await page.getByText('本机模型 qwen3.5:4b').waitFor({ timeout: 120000 })
  const output = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'AI 文案交付' }) })
    .last()
    .locator('p')
  const copy = await output.innerText()
  assert(copy.trim().length > 0)
  console.log('交付', copy)
  await click('任务大厅', 'link')
  await click('我的 YD 文案任务', 'link')
  await page.getByText(copy, { exact: true }).waitFor()
  if (history) {
    const list = page.getByRole('region', { name: '文案订单历史' })
    const entries = []
    for (const state of ['待验收', '已付款', '已退款']) {
      const button = list.getByRole('button', { name: new RegExp(state + '$') }).first()
      const label = await button.innerText()
      const id = label.match(/^#(\d+)/)[1]
      await button.click()
      await page.getByRole('heading', { name: new RegExp('我的任务 #' + id + ' ·') }).waitFor()
      await page.getByText('本机模型 qwen3.5:4b').waitFor()
      entries.push({ label, id, text: await output.innerText() })
    }
    await click('退出钱包登录')
    await list.waitFor({ state: 'hidden' })
    await page.reload()
    await click('签名登录')
    for (const { label, id, text } of entries) {
      await list.getByRole('button', { name: label, exact: true }).click()
      await page.getByRole('heading', { name: new RegExp('我的任务 #' + id + ' ·') }).waitFor()
      await page.getByText(text, { exact: true }).waitFor()
    }
    assert.equal(await rpc.getTransactionCount({ address: deployer }), nonce)
    console.log('PASS 同钱包重新签名后恢复三种状态与原有交付全文', entries.map(({label}) => label))
  } else if (retry) {
    assert.equal(await rpc.getTransactionCount({ address: deployer }), nonce)
    assert.deepEqual(await balances(), [start - 1n, earned, locked + 1n])
    const id = (await page.getByRole('heading', { name: /我的任务 #/ }).innerText()).match(/#(\d+)/)[1]
    // amount 为用于断言的预期 YD 数量。
    const expectBalances = (amount) =>
      page.getByText(`发单人余额 ${amount} · 作者余额 ${earned} YD`).waitFor()
    await expectBalances(start - 1n)
    await rpc.request({ method: 'evm_increaseTime', params: [61] })
    await rpc.request({ method: 'evm_mine' })
    await click('超时退款')
    await status('已退款')
    await expectBalances(start)
    assert.deepEqual(await balances(), [start, earned, locked])
    assert.equal(await rpc.getTransactionCount({ address: deployer }), nonce + 1)
    for (const [functionName, args, reason] of [
      ['refund', [deployer, BigInt(id)], /not refundable/],
      ['accept', [BigInt(id)], /not payable/],
    ]) {
      await assert.rejects(
        rpc.simulateContract({
          address: taskEscrow,
          account,
          abi: parseAbi(['function refund(address,uint256)', 'function accept(uint256)']),
          functionName,
          args,
        }),
        reason,
      )
    }
    await page.reload()
    await status('已退款')
    await page.getByText(copy, { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: /超时退款|重试交付|验收并付款/ }).count(), 0)
    console.log('PASS 原单重试、余额同步、超时退款和防重复结算', await balances())
  } else {
    await click('验收并付款')
    await status('已付款')
    assert.deepEqual(await balances(), [start - 1n, earned + 1n, locked])
    await page.reload()
    await status('已付款')
    await page.getByText(copy, { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '验收并付款' }).count(), 0)
    console.log('PASS 市场选择、任务大厅托管、交付、回访验收、作者到账与刷新恢复', await balances())
  }
} finally {
  await browser.close()
}
