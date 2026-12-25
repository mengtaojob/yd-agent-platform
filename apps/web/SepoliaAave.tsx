import { useEffect, useState } from 'react'
import {
  createPublicClient, createWalletClient, custom, erc20Abi, formatEther, isHash, type Address, type Hex,
} from 'viem'
import { sepolia } from 'viem/chains'
import {
  aaveBalances, aaveGatewayAbi, aaveSepolia, checkSepoliaAave, parseAaveAmount, readAaveReceipt, type AaveAction,
} from '../../packages/chain/sepolia-aave'
import { injectedWallet, requestWallet } from './wallet-login'
import { Link, useUI } from './ui'

type Position = Awaited<ReturnType<typeof aaveBalances>>
type Submitted = { hash: Hex; action: AaveAction; amount: string }
const explorer = 'https://sepolia.etherscan.io/'

/** 从本地存储键 key 恢复并校验尚未确认的 Aave 交易。 */
function readSubmitted(key: string): Submitted | undefined {
  try {
    const entry = JSON.parse(localStorage.getItem(key) || 'null')
    if (entry && isHash(entry.hash) && /^(supply|withdraw)$/.test(entry.action) &&
        typeof entry.amount === 'string' && /^[1-9]\d{0,41}$/.test(entry.amount)) return entry
  } catch {
    // Wallet history remains available when browser storage is blocked.
  }
}

/** Aave ETH 存取页面，通过 auth 会话锁定钱包，通过 sepolia-aave 校验合约及事件。 */
export function SepoliaAave() {
  const { s } = useUI()
  const owner = s.address as Address
  const storageKey = 'yd-sepolia-aave:' + owner
  const [position, setPosition] = useState<Position>()
  const [amount, setAmount] = useState('0.0001')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(() => readSubmitted(storageKey))
  const [confirmed, setConfirmed] = useState<Partial<Record<AaveAction, Submitted>>>({})
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const provider = injectedWallet()
    if (!provider) return
    const client = createPublicClient({ chain: sepolia, transport: custom(provider) })
    let active = true
    void checkSepoliaAave(client).then(() => aaveBalances(client, owner)).then((balances) => {
      if (active) setPosition(balances)
    }).catch(() => {
      if (active) setNotice('暂时无法读取 Aave 持仓，请核对钱包网络或刷新页面。')
    })
    return () => { active = false }
  }, [owner])

  /** action 指定存入、取回或复查回执，存取金额来自页面输入。 */
  async function run(action: AaveAction | 'receipt') {
    const provider = injectedWallet()
    if (busy || !provider) return
    setBusy(true)
    setNotice('')
    const client = createPublicClient({ chain: sepolia, transport: custom(provider), cacheTime: 0 })
    const wallet = createWalletClient({ account: owner, chain: sepolia, transport: custom(provider) })
    const gateway = { address: aaveSepolia.gateway, abi: aaveGatewayAbi }
    const aToken = { address: aaveSepolia.aWeth, abi: erc20Abi }

    /** 核对钱包链 ID、当前地址及平台登录地址。 */
    async function checkWallet() {
      const [chainId, addresses, session] = await Promise.all([
        client.getChainId(), wallet.getAddresses(), requestWallet('auth', 'session'),
      ])
      if (chainId !== sepolia.id || addresses[0] !== owner || session.address !== owner) {
        throw Error('请用登录地址连接 Sepolia 后重试。')
      }
    }
    /** 保存待核验交易 entry，省略时清除交易记录。 */
    function remember(entry?: Submitted) {
      setPending(entry)
      try {
        if (entry) localStorage.setItem(storageKey, JSON.stringify(entry))
        else localStorage.removeItem(storageKey)
      } catch {
        // 本地存储不可用时，当前页面仍可展示区块浏览器链接。
      }
    }
    /** 按 entry 的哈希、方向和最小单位金额等待并核对回执，再刷新持仓。 */
    async function confirm(entry: Submitted) {
      setNotice('等待 Aave 交易确认…')
      const receipt = await client.waitForTransactionReceipt({ hash: entry.hash, timeout: 180000 })
      if (receipt.status !== 'success') {
        remember()
        throw Error('交易未成功，请查看 MetaMask 活动。')
      }
      const settled = readAaveReceipt(receipt, owner, entry.action, BigInt(entry.amount))
      if (settled === undefined) throw Error('交易已入块，暂未能核对 Aave 事件。请查看链上回执。')
      remember()
      setConfirmed((previous) => ({ ...previous, [entry.action]: { ...entry, hash: receipt.transactionHash } }))
      setNotice('')
      try {
        setPosition(await aaveBalances(client, owner))
      } catch {
        setNotice('交易已确认，余额暂时无法刷新。')
      }
    }

    try {
      await checkWallet()
      if (action === 'receipt') {
        if (pending) await confirm(pending)
        return
      }
      if (pending) throw Error('请先核对上一笔交易。')
      const value = parseAaveAmount(amount)
      await checkSepoliaAave(client)
      const balances = await aaveBalances(client, owner)
      let hash: Hex
      // depositETH 的 value 为发送的 wei，owner 接收 aWETH，推荐码传 0。
      if (action === 'supply') {
        if (balances.eth <= value) throw Error('Sepolia ETH 余额不足，请预留 Gas。')
        const { request } = await client.simulateContract({
          ...gateway, account: owner, functionName: 'depositETH', args: [aaveSepolia.pool, owner, 0], value,
        })
        hash = await wallet.writeContract(request)
      } else {
        if (balances.supplied < value) throw Error('aWETH 持仓不足。')
        // withdrawETH 会从钱包转入 aWETH，先按本次取回量检查限额。
        const allowance = await client.readContract({
          ...aToken, functionName: 'allowance', args: [owner, aaveSepolia.gateway],
        })
        if (allowance !== value) {
          setNotice('请在 MetaMask 确认本次取回的 aWETH 限额授权。')
          const approval = await wallet.writeContract({ ...aToken, functionName: 'approve', args: [aaveSepolia.gateway, value] })
          if ((await client.waitForTransactionReceipt({ hash: approval, timeout: 180000 })).status !== 'success') {
            throw Error('aWETH 授权未成功。')
          }
          await checkWallet()
        }
        const { request } = await client.simulateContract({
          ...gateway, account: owner, functionName: 'withdrawETH', args: [aaveSepolia.pool, value, owner],
        })
        hash = await wallet.writeContract(request)
      }
      const entry = { hash, action, amount: value.toString() }
      remember(entry)
      await confirm(entry)
    } catch (error) {
      const detail = error instanceof Error ? error.message : ''
      setNotice(detail.length > 160 ? '操作未完成，请检查钱包活动、持仓或 Aave 储备流动性。' : detail || '操作未完成。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="between">
        <h1>Aave V3 存取</h1>
        <Link to="/wallet">返回钱包</Link>
      </div>
      <section className="card stack">
        <h2>Sepolia ETH · Aave WETH 储备</h2>
        <p>存入后 aWETH 到当前钱包，取回时由 Aave 网关换回 Sepolia ETH。</p>
        <a href={explorer + 'address/' + aaveSepolia.pool} target="_blank" rel="noreferrer">查看 Aave 池</a>
        {position && <p>钱包余额 {formatEther(position.eth)} ETH · Aave 持仓 {formatEther(position.supplied)} aWETH</p>}
        <label>数量（ETH）
          <input inputMode="decimal" value={amount} disabled={busy || !!pending} onChange={(e) => {
            setAmount(e.target.value)
            setNotice('')
          }} />
        </label>
        <div className="row">
          <button type="button" className="primary" disabled={busy || !!pending || !amount}
            onClick={() => void run('supply')}>存入 Aave</button>
          <button type="button" disabled={busy || !!pending || !amount}
            onClick={() => void run('withdraw')}>取回到钱包</button>
        </div>
        {pending && <div className="row">
          <a href={explorer + 'tx/' + pending.hash} target="_blank" rel="noreferrer">查看已广播交易</a>
          <button type="button" disabled={busy} onClick={() => void run('receipt')}>核对回执</button>
        </div>}
        {confirmed.supply && <p role="status">
          已存入 {formatEther(BigInt(confirmed.supply.amount))} ETH ·{' '}
          <a href={explorer + 'tx/' + confirmed.supply.hash} target="_blank" rel="noreferrer">查看存入回执</a>
        </p>}
        {confirmed.withdraw && <p role="status">
          已取回 {formatEther(BigInt(confirmed.withdraw.amount))} ETH ·{' '}
          <a href={explorer + 'tx/' + confirmed.withdraw.hash} target="_blank" rel="noreferrer">查看取回回执</a>
        </p>}
        {notice && <p role="status">{notice}</p>}
      </section>
    </>
  )
}
