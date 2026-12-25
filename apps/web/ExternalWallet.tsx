import { TaskWallet, type TaskNetwork } from './TaskWallet'
import { useEffect, useState } from 'react'
import { encodeFunctionData, getAddress, isAddress, numberToHex, parseAbi, zeroAddress, type Address } from 'viem'
import { foundry } from 'viem/chains'

import { injectedWallet, requestWallet, useWalletLogin } from './wallet-login'

const transferAbi = parseAbi(['function transfer(address to, uint256 amount) returns (bool)'])

/** 调用 /api/wallet 的 action，data 为可选的 JSON 请求体。 */
const walletRequest = (action: string, data?: object) => requestWallet('wallet', action, data)

/** 外部钱包面板。networkId 指定链，networkName 用于展示，copyOnly 将托管面板限制为文案订单。 */
export function ExternalWallet({ networkId = foundry.id, networkName = '本地网络', copyOnly = false }: {
  copyOnly?: boolean
  networkId?: number
  networkName?: string
}) {
  const { address, chainId, busy, setBusy, notice, setNotice, session, setSession, connection, signedIn,
    connect, signIn, signOut } = useWalletLogin('wallet', networkId, copyOnly)
  const [balance, setBalance] = useState<{ address: Address; balance: string; block: string } & Partial<TaskNetwork>>()
  const [balanceError, setBalanceError] = useState('')
  const [recipient, setRecipient] = useState('')
  const [amount, setAmount] = useState('')
  const [sent, setSent] = useState<{ address: Address; hash: string }>()
  /** 用表单收款地址和整数 YD 金额提交 ERC-20 转账，签名前比对钱包与平台的区块。 */
  async function sendYD() {
    const provider = injectedWallet()
    if (!signedIn || !provider || !address) return
    const to = recipient.trim()
    if (!isAddress(to) || getAddress(to) === address || getAddress(to) === zeroAddress) {
      setNotice('请输入有效的其他钱包地址。')
      return
    }
    if (!/^[1-9]\d{0,77}$/.test(amount)) {
      setNotice('请输入正整数 YD 数量。')
      return
    }
    const connectedAt = connection.current
    const value = BigInt(amount)
    setBusy(true)
    setNotice('')
    try {
      const snapshot = await walletRequest('balance')
      if (snapshot.address !== address) throw Error('钱包会话已变化，请重新登录。')
      if (value > BigInt(snapshot.balance)) throw Error('链上 YD 余额不足。')
      if (getAddress(to) === getAddress(snapshot.token)) throw Error('收款地址不能是 YD 合约。')
      const [network, accounts, walletBlock] = await Promise.all([
        provider.request({ method: 'eth_chainId' }),
        provider.request({ method: 'eth_accounts' }),
        provider.request({
          method: 'eth_getBlockByNumber',
          params: [numberToHex(BigInt(snapshot.networkBlock ?? snapshot.block)), false],
        }),
      ])
      if (
        connectedAt !== connection.current ||
        typeof network !== 'string' || Number(network) !== networkId ||
        !Array.isArray(accounts) || typeof accounts[0] !== 'string' || accounts[0].toLowerCase() !== address.toLowerCase()
      ) throw Error('钱包账户或网络已切换，请核对后重试。')
      if (!walletBlock || (walletBlock as { hash?: string }).hash !== snapshot.blockHash) {
        throw Error(networkId === foundry.id ? '钱包连接的节点与平台本地链不一致。' : '钱包和平台读取到的测试网区块不一致，请稍后重试。')
      }
      const data = encodeFunctionData({ abi: transferAbi, functionName: 'transfer', args: [to, value] })
      let hash: unknown
      try {
        hash = await provider.request({
          method: 'eth_sendTransaction',
          params: [{ from: address, to: snapshot.token, data, chainId: numberToHex(networkId) }],
        })
      } catch {
        throw Error('未完成钱包转账，请检查钱包的确认提示和 Gas 余额。')
      }
      if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
        throw Error('钱包未返回交易哈希，请先查看钱包活动。')
      }
      setSent({ address, hash })
      setRecipient('')
      setAmount('')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '转账提交失败。')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!signedIn) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    /** 定期读取 /api/wallet/balance 快照，遇到未授权响应时清除前端会话。 */
    async function refresh() {
      try {
        const response = await fetch('/api/wallet/balance', { signal: controller.signal })
        if (controller.signal.aborted) return
        if (response.status === 401) {
          setSession(undefined)
          return
        }
        if (!response.ok) throw Error('余额暂不可用')
        const result = await response.json()
        if (!controller.signal.aborted && result.address === address) {
          setBalance(result)
          setBalanceError('')
        }
      } catch {
        if (!controller.signal.aborted) {
          // 保留已核对的合约地址，避免网络抖动卸载正在签名的任务表单。
          setBalanceError('暂时无法读取链上 YD 余额，稍后会自动重试。')
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 4000)
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
      setBalance(undefined)
      setBalanceError('')
    }
  }, [signedIn, address, setSession])

  return (
    <section className="card stack">
      <h2>{copyOnly ? '文案订单 · ' + networkName : '外部钱包'}</h2>
      {copyOnly && !signedIn && <p>连接发单钱包并签名登录，即可下单或查看该地址的交付记录。</p>}
      {address && <code>{address}</code>}
      {address && (
        <p>
          {chainId === networkId
            ? '已连接' + networkName + ' ' + networkId
            : '请在钱包中切换到' + networkName + ' ' + networkId + '。'}
        </p>
      )}
      {signedIn && <p role="status">钱包已签名登录</p>}
      {signedIn && !balanceError && balance && balance.address === address && (
        <p>链上余额 <strong>{balance.balance} YD</strong> · 区块 {balance.block}</p>
      )}
      {signedIn && balanceError && <p role="status">{balanceError}</p>}
      {signedIn && !copyOnly && (
        <form className="stack" onSubmit={(event) => { event.preventDefault(); void sendYD() }}>
          <label>
            外部收款地址
            <input required value={recipient} onChange={(event) => setRecipient(event.target.value)} />
          </label>
          <label>
            转账数量（YD）
            <input required inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !!balanceError || !balance || balance.address !== address}>在钱包中确认转账</button>
          {sent?.address === address && sent && <p role="status">交易已提交 <code>{sent.hash}</code></p>}
        </form>
      )}
      {signedIn && balance?.address === address && address && balance?.escrow && balance.usd && balance.token && (
        copyOnly && !balance.copyAuthor ? <p role="alert">当前未配置文案作者，暂停下单。</p> :
        <TaskWallet copyOnly={copyOnly} key={address + balance.escrow} owner={address}
          network={{ escrow: balance.escrow, usd: balance.usd, token: balance.token, copyAuthor: balance.copyAuthor }}
          provider={injectedWallet()!} snapshot={() => walletRequest('balance')} />
      )}
      {session && !signedIn && <p>当前连接和已登录的钱包会话不一致。</p>}
      <div className="row">
        <button type="button" onClick={connect} disabled={busy}>
          {address ? '重新连接外部钱包' : '连接外部钱包'}
        </button>
        {address && !signedIn && (
          <button type="button" onClick={signIn} disabled={busy || chainId !== networkId}>
            签名登录
          </button>
        )}
        {session && <button type="button" onClick={signOut} disabled={busy}>退出钱包登录</button>}
      </div>
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
