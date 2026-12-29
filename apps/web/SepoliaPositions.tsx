import { useEffect, useState } from 'react'
import {
  createPublicClient,
  createWalletClient,
  isHash,
  type Hex,
  custom,
  formatUnits,
  type Address,
} from 'viem'
import { sepolia } from 'viem/chains'
import { ExternalLink, RefreshCw } from 'lucide-react'
import {
  payoutCall,
  payoutReceipt,
  verifyHolding,
  initialDeposit,
  readHoldings,
  type Holding,
} from '../../packages/chain/sepolia-positions'
import { manager } from '../../packages/chain/sepolia-liquidity'
import { Link, useUI } from './ui'
import { injectedWallet, requestWallet } from './wallet-login'

const explorer = 'https://sepolia.etherscan.io/'
type Snapshot = Awaited<ReturnType<typeof readHoldings>>
type Origin = Awaited<ReturnType<typeof initialDeposit>>
function Amounts({ values }: { values: readonly [bigint, bigint] }) {
  return (
    <div className="lp-amounts">
      <span>
        <b>{formatUnits(values[0], 6)}</b> MockUSDC
      </span>
      <span>
        <b>{String(values[1])}</b> YD
      </span>
    </div>
  )
}
function FirstDeposit({ id, block }: { id: bigint; block: bigint }) {
  const [origin, setOrigin] = useState<Origin>()
  const [error, setError] = useState(false)
  const [start] = useState(block)
  useEffect(() => {
    const provider = injectedWallet()
    if (!provider) return
    let active = true
    const client = createPublicClient({ chain: sepolia, transport: custom(provider, { retryCount: 0 }) })
    void initialDeposit(client, id, start)
      .then((result) => {
        if (active) setOrigin(result)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [id, start])
  return (
    <div>
      <small>
        首次投入{' '}
        {origin && (
          <a href={explorer + 'tx/' + origin.hash} target="_blank" rel="noreferrer">
            建仓回执 <ExternalLink size={12} />
          </a>
        )}
      </small>
      {origin ? (
        <Amounts values={origin.amounts} />
      ) : (
        <p>{error ? '节点暂未返回历史记录' : '正在查询建仓记录…'}</p>
      )}
    </div>
  )
}
type Choice = { item: Holding; withdraw: boolean }
type Pending = { id: string; withdraw: boolean; hash: Hex }
function saved(key: string): Pending | undefined {
  try {
    const tx = JSON.parse(localStorage.getItem(key) || 'null')
    if (tx && isHash(tx.hash) && /^\d+$/.test(tx.id) && typeof tx.withdraw === 'boolean') return tx
  } catch {
    // 隐私模式下保留内存中的回执链接。
  }
}
function usePayout(owner: Address, reload: () => void) {
  const key = 'yd-position-payout:' + owner
  const [pending, setPending] = useState(() => saved(key))
  const [busy, setBusy] = useState(false)
  const [choice, select] = useState<Choice>()
  const [message, notify] = useState('')
  const [last, setLast] = useState<Hex>()
  function remember(tx?: Pending) {
    setPending(tx)
    try {
      if (tx) localStorage.setItem(key, JSON.stringify(tx))
      else localStorage.removeItem(key)
    } catch {
      /* 回执链接仍可用 */
    }
  }
  async function execute() {
    if (busy) return
    const provider = injectedWallet()
    if (!provider) return notify('请连接钱包。')
    const client = createPublicClient({ chain: sepolia, transport: custom(provider), cacheTime: 0 })
    const wallet = createWalletClient({ account: owner, chain: sepolia, transport: custom(provider) })
    async function check() {
      const [chain, [account], session] = await Promise.all([
        client.getChainId(),
        wallet.getAddresses(),
        requestWallet('auth', 'session'),
      ])
      if (chain !== sepolia.id || account !== owner || session.address !== owner)
        throw Error('请用当前登录地址连接 Sepolia。')
    }
    setBusy(true)
    setLast(undefined)
    notify('正在核对仓位…')
    try {
      await check()
      let tx = pending || saved(key)
      if (!tx) {
        if (!choice) return
        const { item, withdraw } = choice
        const { position, timestamp } = await verifyHolding(client, owner, item.tokenId)
        if (
          position.liquidity !== item.liquidity ||
          String(position.principal) !== String(item.principal) ||
          String(position.claim) !== String(item.claim)
        ) {
          select(undefined)
          reload()
          throw Error('仓位数量已变化，请重新核对。')
        }
        const { request } = await client.simulateContract({
          ...payoutCall(owner, position, withdraw, timestamp),
          account: owner,
        })
        await check()
        notify('请在钱包核对后确认。')
        const hash = await wallet.writeContract(request)
        tx = { hash, id: String(item.tokenId), withdraw }
      }
      remember(tx)
      select(undefined)
      notify('等待交易确认，请勿重复提交。')
      const receipt = await client.waitForTransactionReceipt({ hash: tx.hash, timeout: 120000 })
      await check()
      setLast(receipt.transactionHash)
      if (receipt.status !== 'success') {
        remember()
        throw Error('交易已回滚，请查看回执。')
      }
      const actual = payoutReceipt(receipt, owner, BigInt(tx.id), tx.withdraw)
      if (!actual) throw Error('未核实到账，先查看回执，勿重复提交。')
      remember()
      notify(
        '仓位 #' +
          tx.id +
          (tx.withdraw ? ' 撤回成功' : ' 领取成功') +
          '，收到 ' +
          formatUnits(actual[0], 6) +
          ' MockUSDC 和 ' +
          actual[1] +
          ' YD。',
      )
      reload()
    } catch (e) {
      notify(
        e instanceof Error && e.message.length < 100
          ? e.message
          : '操作未完成，请核对钱包活动和交易回执。',
      )
    } finally {
      setBusy(false)
    }
  }
  return { choice, select, busy, pending, execute, message, last }
}

function Position({
  item,
  snapshot,
  actions,
}: {
  item: Holding
  snapshot: Snapshot
  actions: ReturnType<typeof usePayout>
}) {
  const { choice, select, busy, pending, execute } = actions
  const { tokenId, lower, upper, liquidity, principal, claim } = item
  const active = liquidity > 0n && lower <= snapshot.tick && snapshot.tick < upper
  const full = lower === -887220 && upper === 887220
  const share =
    active && snapshot.active ? Number((liquidity * 100000000n) / snapshot.active) / 1000000 : 0
  return (
    <article className="card">
      <div className="between">
        <div className="row">
          <h2>仓位 #{String(tokenId)}</h2>
          <span className={active ? 'lp-active' : 'muted'}>
            {!liquidity ? '已撤出' : active ? '区间内' : '区间外'}
          </span>
        </div>
        <a href={explorer + 'nft/' + manager + '/' + tokenId} target="_blank" rel="noreferrer">
          查看仓位 NFT <ExternalLink size={13} />
        </a>
      </div>
      <p>
        {full ? '全价格范围' : '自定义区间'} · 当前活跃流动性占比{' '}
        {active && share === 0 ? '< 0.000001' : share}%
      </p>
      <div className="grid lp-metrics">
        <FirstDeposit id={tokenId} block={snapshot.blockNumber} />
        <div>
          <small>预计可撤回本金</small>
          <Amounts values={principal} />
        </div>
        <div>
          <small>{item.hasOwed ? '待领取合计（可能含已撤本金）' : '待领取手续费'}</small>
          <Amounts values={claim} />
        </div>
      </div>
      {!!liquidity && (
        <p className="lp-warning">
          YD 只能按整数结算。存入向上取整，撤回向下取整，即使价格不变也可能少收 1
          YD。以上为当前区块模拟值。
        </p>
      )}
      {choice?.item === item ? (
        <div className="stack tight">
          <h3>{choice.withdraw ? '撤回全部本金并领取待收款项' : '领取待收款项'} · 预计到账</h3>
          <Amounts
            values={choice.withdraw ? [principal[0] + claim[0], principal[1] + claim[1]] : claim}
          />
          <p>
            转入当前登录钱包，网络费使用 SepoliaETH。
            {choice.withdraw
              ? '撤回后仓位不再赚取手续费，保留 NFT。每种本金最低到账为预估量的 99%（向上取整）。'
              : '现有流动性保持不变。'}
          </p>
          <div className="row">
            <button type="button" disabled={busy} onClick={() => select(undefined)}>
              取消
            </button>
            <button type="button" className="primary" disabled={busy} onClick={() => void execute()}>
              {choice.withdraw ? '确认全部撤回' : '确认领取'}
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          {full && !busy && !pending && !choice && (
            <Link to={'/wallet/liquidity/' + tokenId}>追加流动性</Link>
          )}
          <button
            type="button"
            disabled={busy || !!pending || !!choice || (!claim[0] && !claim[1])}
            onClick={() => select({ item, withdraw: false })}
          >
            {item.hasOwed ? '领取待收款项' : '领取手续费'}
          </button>
          <button
            type="button"
            disabled={busy || !!pending || !!choice || (!principal[0] && !principal[1])}
            onClick={() => select({ item, withdraw: true })}
          >
            全部撤回
          </button>
        </div>
      )}
    </article>
  )
}
export function SepoliaPositions() {
  const owner = useUI().s.address as Address
  const [query, setQuery] = useState({ page: 0 })
  const { page } = query
  const actions = usePayout(owner, () => setQuery({ page }))
  const locked = actions.busy || !!actions.choice
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setSnapshot(undefined)
    setError('')
    async function load() {
      const provider = injectedWallet()
      if (!provider) throw Error()
      const client = createPublicClient({ chain: sepolia, transport: custom(provider), cacheTime: 0 })
      if ((await client.getChainId()) !== sepolia.id) throw Error()
      const result = await readHoldings(client, owner, query.page)
      if (active) setSnapshot(result)
    }
    void load().catch(() => {
      if (active) setError('读取失败，请检查 Sepolia 钱包连接后重试。')
    })
    return () => {
      active = false
    }
  }, [owner, query])
  return (
    <>
      <div className="between">
        <h1>我的流动性仓位</h1>
        <div className="row">
          <Link to="/wallet">返回钱包</Link>
          <button
            type="button"
            disabled={locked || (!snapshot && !error)}
            onClick={() => setQuery({ page })}
          >
            <RefreshCw size={14} />
            刷新仓位
          </button>
          <Link to="/wallet/liquidity" cls="btn primary lp-add">
            添加流动性
          </Link>
        </div>
      </div>
      <div className="card">
        <div className="between">
          <div>
            <h2>MockUSDC / YD</h2>
            <small>Sepolia 测试网 · Uniswap V3 · 0.3%</small>
          </div>
          {snapshot && (
            <div>
              <small>当前池价</small>
              <h3>1 YD ≈ {formatUnits((1n << 192n) / snapshot.price ** 2n, 6)} MockUSDC</h3>
            </div>
          )}
          {snapshot && (
            <a href={explorer + 'address/' + snapshot.pool} target="_blank" rel="noreferrer">
              查看兑换池 <ExternalLink size={13} />
            </a>
          )}
        </div>
      </div>
      {(actions.message || actions.last || actions.pending) && (
        <div className="card row" role="status">
          {actions.message}
          {actions.pending && (
            <button type="button" disabled={actions.busy} onClick={() => void actions.execute()}>
              核对已提交交易
            </button>
          )}
          {(actions.pending || actions.last) && (
            <a
              href={explorer + 'tx/' + (actions.pending?.hash || actions.last)}
              target="_blank"
              rel="noreferrer"
            >
              查看交易回执
            </a>
          )}
        </div>
      )}
      {!snapshot ? (
        <p role="status">{error || '正在读取链上仓位…'}</p>
      ) : (
        <>
          {!!snapshot.failed && <p role="alert">有 {snapshot.failed} 个仓位读取失败，请刷新重试。</p>}
          {!snapshot.positions.length && !snapshot.failed && (
            <section className="card">
              <h2>{snapshot.more || page ? '本页没有匹配的仓位' : '当前钱包暂无该池仓位'}</h2>
              <p>只显示当前地址持有的 MockUSDC / YD 0.3% 仓位。</p>
            </section>
          )}
          {snapshot.positions.map((item) => (
            <Position key={String(item.tokenId)} item={item} snapshot={snapshot} actions={actions} />
          ))}
          <div className="between">
            <small>区块 #{String(snapshot.blockNumber)} · 按当前钱包持有的 V3 仓位分页</small>
            <div className="row">
              {page > 0 && (
                <button type="button" disabled={locked} onClick={() => setQuery({ page: page - 1 })}>
                  上一页
                </button>
              )}
              {snapshot.more && (
                <button type="button" disabled={locked} onClick={() => setQuery({ page: page + 1 })}>
                  下一页
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}
