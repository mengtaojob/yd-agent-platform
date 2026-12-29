import { useEffect, useState } from 'react'
import {
  createPublicClient,
  createWalletClient,
  custom,
  erc20Abi,
  formatUnits,
  isHash,
  parseEventLogs,
  isAddressEqual,
  type Address,
  type Hex,
} from 'viem'
import { sepolia } from 'viem/chains'
import {
  depositAmounts,
  liquidityState,
  manager,
  mintCall,
  mintedPosition,
  positionAbi,
} from '../../packages/chain/sepolia-liquidity'
import { increaseCall, verifyHolding } from '../../packages/chain/sepolia-positions'
import { swapTokens, type SwapAsset } from '../../packages/chain/sepolia-swap'
import { Link, useUI } from './ui'
import { injectedWallet, requestWallet } from './wallet-login'

const explorer = 'https://sepolia.etherscan.io/'
type Action = SwapAsset | 'mint'
type Pending = { action: Action; hash: Hex }
type State = Awaited<ReturnType<typeof liquidityState>>
const usd = (value: bigint) => formatUnits(value, 6)

function pendingTx(key: string): Pending | undefined {
  try {
    const tx = JSON.parse(localStorage.getItem(key) || 'null')
    if (tx && isHash(tx.hash) && ['usd', 'yd', 'mint'].includes(tx.action)) return tx
  } catch {
    // 浏览器禁用存储时仍保留本页的交易记录。
  }
}

export function SepoliaLiquidity({ tokenId }: { tokenId?: bigint }) {
  const owner = useUI().s.address as Address
  const key = 'yd-sepolia-liquidity:' + owner + (tokenId ? ':' + tokenId : '')
  const [state, setState] = useState<State>()
  const [input, setInput] = useState('2')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(() => pendingTx(key))
  const [done, setDone] = useState<string>()
  const [last, setLast] = useState<Hex>()
  const yd = /^\d{1,24}$/.test(input) ? BigInt(input) : 0n
  const amounts = state && yd > 0n ? depositAmounts(yd, state.price) : undefined
  const assets = ['usd', 'yd'] as const
  const insufficient = assets.find((asset) => state && amounts && state.balances[asset] < amounts[asset])
  const next =
    assets.find((asset) => state && amounts && state.approved[asset] < amounts[asset]) ?? 'mint'

  useEffect(() => {
    let active = true
    const provider = injectedWallet()
    if (!provider) {
      setNotice('请连接 MetaMask。')
      return
    }
    const client = createPublicClient({ chain: sepolia, transport: custom(provider) })
    void client
      .getChainId()
      .then(async (id) => {
        if (id !== sepolia.id) throw Error()
        const snapshot = await liquidityState(client, owner)
        if (active) setState(snapshot)
      })
      .catch(() => {
        if (active) setNotice('请检查 Sepolia 网络后刷新余额。')
      })
    return () => {
      active = false
    }
  }, [owner])

  function remember(tx?: Pending) {
    setPending(tx)
    try {
      if (tx) localStorage.setItem(key, JSON.stringify(tx))
      else localStorage.removeItem(key)
    } catch {
      // 回执仍可通过页面的区块浏览器链接核对。
    }
  }

  // 每次点击最多发出一笔交易。授权确认后只刷新状态，不自动发起下一次签名。
  async function run(action: Action | 'refresh' | 'receipt') {
    const provider = injectedWallet()
    if (busy) return
    if (!provider) return setNotice('请连接 MetaMask。')
    const client = createPublicClient({ chain: sepolia, transport: custom(provider), cacheTime: 0 })
    const wallet = createWalletClient({ account: owner, chain: sepolia, transport: custom(provider) })
    async function check() {
      const [id, accounts, session] = await Promise.all([
        client.getChainId(),
        wallet.getAddresses(),
        requestWallet('auth', 'session'),
      ])
      if (id !== sepolia.id || accounts[0] !== owner || session.address !== owner) {
        throw Error('请用当前登录地址连接 Sepolia。')
      }
    }
    async function confirm(tx: Pending) {
      setNotice('等待链上确认，请勿重复提交…')
      const receipt = await client.waitForTransactionReceipt({ hash: tx.hash, timeout: 120000 })
      await check()
      setLast(receipt.transactionHash)
      if (receipt.status === 'reverted') {
        remember()
        setState(undefined)
        throw Error('交易执行失败，请查看回执并刷新余额。')
      }
      if (tx.action === 'mint') {
        const position = tokenId
          ? parseEventLogs({
              abi: positionAbi,
              eventName: 'IncreaseLiquidity',
              logs: receipt.logs.filter((log) => isAddressEqual(log.address, manager)),
            }).find((log) => log.args.tokenId === tokenId && log.args.liquidity > 0n)?.args
          : mintedPosition(receipt, owner)
        if (!position) throw Error('交易已确认，但未核实仓位。请先查看回执，勿重复建仓。')
        setDone(
          '仓位 #' +
            position.tokenId +
            (tokenId ? ' 追加成功，实际投入 ' : ' 创建成功，实际投入 ') +
            usd(position.amount0) +
            ' MockUSDC 和 ' +
            position.amount1 +
            ' YD。',
        )
      }
      remember()
      setState(undefined)
      setNotice(tx.action === 'mint' ? '' : swapTokens[tx.action].symbol + ' 授权交易已确认。')
      try {
        setState(await liquidityState(client, owner))
      } catch {
        setNotice('交易已确认，请手动刷新余额。')
      }
    }

    setBusy(true)
    setNotice('')
    try {
      await check()
      const existing = pending || pendingTx(key)
      if (existing) {
        setPending(existing)
        await confirm(existing)
        return
      }
      const fresh = await liquidityState(client, owner)
      setState(fresh)
      if (action === 'refresh' || action === 'receipt' || !amounts || done) return
      const current = depositAmounts(amounts.yd, fresh.price)
      if (current.usd !== amounts.usd) throw Error('池价已变化，请核对新的投入数量。')
      if (assets.some((asset) => fresh.balances[asset] < amounts[asset])) throw Error('代币余额不足。')
      if (tokenId) {
        const { position } = await verifyHolding(client, owner, tokenId)
        if (position.lower !== -887220 || position.upper !== 887220)
          throw Error('仅支持追加全范围仓位。')
      }
      let hash: Hex
      setNotice('请在钱包中核对并确认本次操作。')
      if (action === 'mint') {
        if (assets.some((asset) => fresh.approved[asset] < amounts[asset]))
          throw Error('请先完成两项授权。')
        const block = await client.getBlock()
        if (tokenId) {
          const { request } = await client.simulateContract({
            ...increaseCall(tokenId, amounts, block.timestamp),
            account: owner,
          })
          await check()
          hash = await wallet.writeContract(request)
        } else {
          const { request } = await client.simulateContract({
            ...mintCall(owner, amounts, block.timestamp),
            account: owner,
          })
          await check()
          hash = await wallet.writeContract(request)
        }
      } else {
        if (fresh.approved[action] >= amounts[action]) return setNotice('授权额度已足够。')
        await check()
        hash = await wallet.writeContract({
          address: swapTokens[action].address,
          abi: erc20Abi,
          functionName: 'approve',
          args: [manager, amounts[action]],
        })
      }
      remember({ action, hash })
      await confirm({ action, hash })
    } catch (error) {
      const detail = error instanceof Error ? error.message : ''
      setNotice(
        detail && detail.length < 135 ? detail : '操作未完成，请检查钱包活动。已提交的交易可核对回执。',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="between">
        <h1>{tokenId ? '追加流动性 · #' + tokenId : '添加流动性'}</h1>
        <div className="row">
          <Link to="/wallet/positions">我的流动性仓位</Link>
          <Link to="/wallet">返回钱包</Link>
        </div>
      </div>
      <section className="card stack">
        <div className="between">
          <h2>MockUSDC / YD</h2>
          <button type="button" disabled={busy || !!pending} onClick={() => void run('refresh')}>
            刷新余额与报价
          </button>
        </div>
        <p>Sepolia 测试网 · Uniswap V3 · 0.3% · 全价格范围</p>
        {state && (
          <p>
            可用余额 {state.balances.yd.toString()} YD · {usd(state.balances.usd)} MockUSDC
          </p>
        )}
        {!done && (
          <>
            <p className="lp-warning">YD 只能按整数结算。小额投入在撤回时可能因取整少收 1 YD。</p>
            <label>
              投入 YD（正整数）
              <input
                inputMode="numeric"
                value={input}
                disabled={busy || !!pending || !!done}
                onChange={(e) => {
                  setInput(e.target.value)
                  setNotice('')
                }}
              />
            </label>
            <p>
              配对上限 <b>{amounts ? usd(amounts.usd) : '—'} MockUSDC</b>
            </p>
            <small>
              按池价估算。每种代币的实际投入最多比上限少 1%，否则交易回滚。网络费使用 SepoliaETH。
            </small>
            {assets.map((asset, i) => {
              const ready = state && amounts && state.approved[asset] >= amounts[asset]
              const symbol = swapTokens[asset].symbol
              return (
                <div className="between line" key={asset}>
                  <span>
                    {i + 1}. {symbol} 授权 {amounts && (ready ? '· 额度充足' : '· 待授权')}
                  </span>
                  <button
                    type="button"
                    disabled={
                      busy || !!pending || !!done || !amounts || !!insufficient || next !== asset
                    }
                    onClick={() => void run(asset)}
                  >
                    {ready ? '无需重复授权' : '授权 ' + symbol}
                  </button>
                </div>
              )
            })}
            {insufficient && (
              <p>
                {swapTokens[insufficient].symbol} 余额不足。<Link to="/wallet/swap">去兑换</Link>
              </p>
            )}
            {!yd && <p>请输入正整数 YD。</p>}
          </>
        )}
        {pending ? (
          <button type="button" disabled={busy} onClick={() => void run('receipt')}>
            核对已提交交易
          </button>
        ) : done ? (
          <p>{done}</p>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={busy || !amounts || !!insufficient || next !== 'mint'}
            onClick={() => void run('mint')}
          >
            {tokenId ? '3. 追加到仓位 #' + tokenId : '3. 创建仓位'}
          </button>
        )}
        <p role="status">{notice}</p>
        <div className="row">
          {state && (
            <a href={explorer + 'address/' + state.pool} target="_blank" rel="noreferrer">
              查看兑换池
            </a>
          )}
          <a href={explorer + 'address/' + manager} target="_blank" rel="noreferrer">
            授权对象与仓位合约
          </a>
          {(pending || last) && (
            <a href={explorer + 'tx/' + (pending?.hash || last)} target="_blank" rel="noreferrer">
              查看交易回执
            </a>
          )}
        </div>
      </section>
    </>
  )
}
