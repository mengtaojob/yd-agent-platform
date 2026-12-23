import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { createWalletClient, createPublicClient, http, hexToString, erc20Abi, getAddress } from 'viem'
import { sepolia } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { sepoliaConfig } from '../packages/storage/sepolia.mjs'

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
      assert(
        message.includes(origin + '/tasks?agent=copy'),
      )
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
  const click = (name, role = 'button') => page.getByRole(role, { name, exact: true }).click()
  await page.goto(origin)
  await click('文案')
  await click('下单写文案 · 1 YD', 'link')
  await page.getByRole('heading', { name: '我的 YD 文案任务' }).waitFor()
  await click('签名登录')
  await page.getByLabel('文案需求').fill('给社区面包店写一段清晨出炉的海报文案，不虚构优惠。')
  await click('用 1 YD 下单托管')
  const status = (state) => page.getByText('1 YD · ' + state, { exact: true }).waitFor()
  await status('托管中')
  assert.deepEqual(await balances(), [start - 1n, earned, locked + 1n])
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
  await click('验收并付款')
  await status('已付款')
  assert.deepEqual(await balances(), [start - 1n, earned + 1n, locked])
  await page.reload()
  await status('已付款')
  await page.getByText(copy, { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '验收并付款' }).count(), 0)
  console.log('PASS 市场选择、任务大厅托管、交付、回访验收、作者到账与刷新恢复', await balances())
} finally {
  await browser.close()
}
