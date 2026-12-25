import { useEffect, useState } from 'react'
import {
  createPublicClient, createWalletClient, custom, erc20Abi, formatUnits, isAddress, isHash,
  parseEventLogs, type Address, type Hex,
} from 'viem'
import { sepolia } from 'viem/chains'
import {
  parseSwapAmount, quoteSwap, swapBalances, swapCalldata, swapFee, swapRouterAbi, swapSlippageBps,
  swapTokens, uniswapSepolia, type SwapAsset,
} from '../../packages/chain/sepolia-swap'
import { Link, useUI } from './ui'
import { injectedWallet, requestWallet } from './wallet-login'

type Quote = Awaited<ReturnType<typeof quoteSwap>>
type Submitted = { hash: Hex; pool: Address; output: SwapAsset }
const explorer = 'https://sepolia.etherscan.io/'

/** 从本地存储键 key 读取待核验的兑换交易。 */
function readSubmitted(key: string): Submitted | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    if (value && isHash(value.hash) && isAddress(value.pool) && ['yd', 'usd'].includes(value.output)) return value
  } catch {
    // The wallet activity still has the transaction hash if browser storage is unavailable.
  }
}

/** YD 与 MockUSDC 的 Sepolia 兑换页，报价和 calldata 由 sepolia-swap 提供。 */
export function SepoliaSwap() {
  const { s } = useUI()
  const owner = s.address as Address
  const key = 'yd-sepolia-swap:' + owner
  const [asset, setAsset] = useState<SwapAsset>('yd')
  const [amount, setAmount] = useState('')
  const [quote, setQuote] = useState<Quote>()
  const [balances, setBalances] = useState<Awaited<ReturnType<typeof swapBalances>>>()
  const [submitted, setSubmitted] = useState(() => readSubmitted(key))
  const [completed, setCompleted] = useState<{ hash: Hex; received: string }>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const output = asset === 'yd' ? 'usd' : 'yd'
  const outputToken = swapTokens[output]

  useEffect(() => {
    const provider = injectedWallet()
    if (!provider) return
    const client = createPublicClient({ chain: sepolia, transport: custom(provider) })
    let active = true
    void client.getChainId().then(async (id) => {
      if (id !== sepolia.id) throw Error('请切换到 Sepolia。')
      const result = await swapBalances(client, owner)
      if (active) setBalances(result)
    }).catch(() => { if (active) setMessage('暂时无法读取代币余额，请核对钱包网络。') })
    return () => { active = false }
  }, [owner])

  /** action 指定询价、兑换或核对已有回执。 */
  async function run(action: 'quote' | 'swap' | 'receipt') {
    const provider = injectedWallet()
    if (!provider || busy) return
    const client = createPublicClient({ chain: sepolia, transport: custom(provider), cacheTime: 0 })
    const wallet = createWalletClient({ account: owner, chain: sepolia, transport: custom(provider) })
    setBusy(true)
    setMessage('')
    /** 验证钱包仍连接登录地址和 Sepolia，供签名前后复用。 */
    async function checkWallet() {
      const [chainId, accounts, session] = await Promise.all([
        client.getChainId(), wallet.getAddresses(), requestWallet('auth', 'session'),
      ])
      if (chainId !== sepolia.id || accounts[0] !== owner || session.address !== owner) {
        throw Error('请用当前登录地址连接 Sepolia 后重试。')
      }
    }
    /** 保存待确认交易 value，省略时移除本地记录。 */
    function remember(value?: Submitted) {
      setSubmitted(value)
      try {
        if (value) localStorage.setItem(key, JSON.stringify(value))
        else localStorage.removeItem(key)
      } catch {
        // 本地存储不可用时，仍可在当前页面和钱包活动中查看哈希。
      }
    }
    /** 用 tx 中的哈希查询回执并核对代币从流动性池转入当前钱包的日志，确认后刷新余额。 */
    async function confirm(tx: Submitted) {
      setMessage('等待兑换交易确认…')
      const receipt = await client.waitForTransactionReceipt({ hash: tx.hash, timeout: 180000 })
      remember()
      if (receipt.status !== 'success') throw Error('兑换未成交，请重新获取报价。')
      const token = swapTokens[tx.output]
      const transfer = parseEventLogs({
        abi: erc20Abi, eventName: 'Transfer',
        logs: receipt.logs.filter((log) => log.address.toLowerCase() === token.address.toLowerCase()),
      }).find(({ args }) => args.from === tx.pool && args.to === owner)
      if (!transfer) throw Error('交易已确认，请在区块浏览器核对到账金额。')
      setCompleted({
        hash: receipt.transactionHash,
        received: formatUnits(transfer.args.value, token.decimals) + ' ' + token.symbol,
      })
      setMessage('')
      try {
        setBalances(await swapBalances(client, owner))
      } catch {
        setMessage('交易已确认，余额暂时无法刷新。')
      }
    }
    try {
      await checkWallet()
      if (action === 'receipt') {
        if (submitted) await confirm(submitted)
        return
      }
      const units = parseSwapAmount(amount, asset)
      if (action === 'quote') {
        setQuote(undefined)
        setCompleted(undefined)
        setQuote(await quoteSwap(client, asset, units))
        return
      }
      if (!quote || submitted || quote.tokenIn !== swapTokens[asset].address || quote.amountIn !== units) {
        throw Error('请先获取当前兑换的报价。')
      }
      /** 按链上区块时间检查报价 current 是否过期，授权后再次执行。 */
      async function checkQuote(current: Quote) {
        if ((await client.getBlock()).timestamp >= current.deadline) {
          setQuote(undefined)
          throw Error('报价已过期，请重新获取。')
        }
      }
      await checkQuote(quote)
      const token = { address: quote.tokenIn, abi: erc20Abi }
      if (await client.readContract({ ...token, functionName: 'balanceOf', args: [owner] }) < quote.amountIn) {
        throw Error(swapTokens[asset].symbol + ' 余额不足。')
      }
      const allowance = await client.readContract({ ...token, functionName: 'allowance', args: [owner, uniswapSepolia.router] })
      if (allowance !== quote.amountIn) {
        setMessage('请在钱包确认本次兑换的代币授权。')
        const approval = await wallet.writeContract({ ...token, functionName: 'approve', args: [uniswapSepolia.router, quote.amountIn] })
        if ((await client.waitForTransactionReceipt({ hash: approval, timeout: 180000 })).status !== 'success') {
          throw Error('授权未成功。')
        }
        await checkWallet()
        await checkQuote(quote)
      }
      const { request } = await client.simulateContract({
        account: owner, address: uniswapSepolia.router, abi: swapRouterAbi, functionName: 'multicall',
        args: [quote.deadline, [swapCalldata(quote, owner)]],
      })
      const hash = await wallet.writeContract(request)
      const tx: Submitted = { hash, pool: quote.pool, output }
      remember(tx)
      setQuote(undefined)
      await confirm(tx)
    } catch (error) {
      const detail = error instanceof Error ? error.message : ''
      setMessage(detail.length > 160
        ? '操作未完成，请查看钱包活动或重新获取报价。'
        : detail || '操作未完成。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="between">
        <h1>Sepolia 兑换</h1>
        <Link to="/wallet">返回钱包</Link>
      </div>
      <section className="card stack">
        <h2>YD / MockUSDC</h2>
        <p>Uniswap v3 · 兑换池费率 {swapFee / 10000}% · 滑点容忍度 {Number(swapSlippageBps) / 100}%</p>
        <fieldset className="fields" disabled={busy || !!submitted}>
          <label>兑换方向
            <select value={asset} onChange={(e) => {
              setAsset(e.target.value as SwapAsset)
              setAmount('')
              setQuote(undefined)
              setCompleted(undefined)
              setMessage('')
            }}>
              <option value="yd">YD → MockUSDC</option>
              <option value="usd">MockUSDC → YD</option>
            </select>
          </label>
          <label>支付数量（{swapTokens[asset].symbol}）
            <input inputMode={asset === 'yd' ? 'numeric' : 'decimal'} value={amount}
              placeholder={asset === 'yd' ? '4' : '2'} onChange={(e) => {
                setAmount(e.target.value)
                setQuote(undefined)
                setCompleted(undefined)
              }} />
          </label>
        </fieldset>
        {balances && <p>测试币余额 · {formatUnits(balances.yd, 0)} YD · {formatUnits(balances.usd, 6)} MockUSDC</p>}
        <div className="row">
          <button type="button" disabled={busy || !!submitted || !amount} onClick={() => void run('quote')}>获取报价</button>
          <button type="button" className="primary" disabled={busy || !quote || !!submitted} onClick={() => void run('swap')}>确认兑换</button>
        </div>
        {quote && <>
          <p>预计收到 {formatUnits(quote.amountOut, outputToken.decimals)} {outputToken.symbol}
            {' · '}最少收到 {formatUnits(quote.minimumOut, outputToken.decimals)} {outputToken.symbol}</p>
          <a href={explorer + 'address/' + quote.pool} target="_blank" rel="noreferrer">查看兑换池</a>
        </>}
        {submitted && <div className="row">
          <a href={explorer + 'tx/' + submitted.hash} target="_blank" rel="noreferrer">查看已广播交易</a>
          <button type="button" disabled={busy} onClick={() => void run('receipt')}>核对回执</button>
        </div>}
        {completed && <p role="status">
          已收到 {completed.received}{' · '}
          <a href={explorer + 'tx/' + completed.hash} target="_blank" rel="noreferrer">查看兑换回执</a>
        </p>}
        {message && <p role="status">{message}</p>}
      </section>
    </>
  )
}
