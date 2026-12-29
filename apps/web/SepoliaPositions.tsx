import { useEffect, useState } from 'react'
import { createPublicClient, custom, formatUnits, type Address } from 'viem'
import { sepolia } from 'viem/chains'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { initialDeposit, readHoldings, type Holding } from '../../packages/chain/sepolia-positions'
import { manager } from '../../packages/chain/sepolia-liquidity'
import { Link, useUI } from './ui'
import { injectedWallet } from './wallet-login'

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
function Position({ item, snapshot }: { item: Holding; snapshot: Snapshot }) {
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
    </article>
  )
}
export function SepoliaPositions() {
  const owner = useUI().s.address as Address
  const [query, setQuery] = useState({ page: 0 })
  const { page } = query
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
          <button type="button" disabled={!snapshot && !error} onClick={() => setQuery({ page })}>
            <RefreshCw size={14} />
            刷新仓位
          </button>
          <Link to="/wallet/liquidity" cls="btn primary">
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
            <Position key={String(item.tokenId)} item={item} snapshot={snapshot} />
          ))}
          <div className="between">
            <small>区块 #{String(snapshot.blockNumber)} · 按当前钱包持有的 V3 仓位分页</small>
            <div className="row">
              {page > 0 && (
                <button type="button" onClick={() => setQuery({ page: page - 1 })}>
                  上一页
                </button>
              )}
              {snapshot.more && (
                <button type="button" onClick={() => setQuery({ page: page + 1 })}>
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
