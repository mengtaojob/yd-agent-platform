import { useCallback, useEffect, useRef, useState } from 'react'
import { getAddress, isAddress, type Address } from 'viem'
import { foundry } from 'viem/chains'

type Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
  on?(event: string, listener: () => void): void
  removeListener?(event: string, listener: () => void): void
}

function injectedWallet() {
  return (window as Window & { ethereum?: Provider }).ethereum
}

export function ExternalWallet() {
  const [address, setAddress] = useState<Address>()
  const [chainId, setChainId] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const connection = useRef(0)

  const readWallet = useCallback(async (provider: Provider, accountsMethod = 'eth_accounts') => {
    const requestId = ++connection.current
    const accounts = await provider.request({ method: accountsMethod })
    const network = await provider.request({ method: 'eth_chainId' })
    if (connection.current !== requestId) return
    const first = Array.isArray(accounts) ? accounts[0] : undefined
    setAddress(typeof first === 'string' && isAddress(first) ? getAddress(first) : undefined)
    setChainId(typeof network === 'string' ? Number(network) : undefined)
  }, [])

  useEffect(() => {
    const provider = injectedWallet()
    if (!provider) return
    const changed = () => {
      setAddress(undefined)
      setChainId(undefined)
      void readWallet(provider).catch(() => setNotice('无法读取钱包连接，请重试。'))
    }
    changed()
    for (const event of ['accountsChanged', 'chainChanged', 'connect', 'disconnect']) {
      provider.on?.(event, changed)
    }
    return () => {
      connection.current++
      for (const event of ['accountsChanged', 'chainChanged', 'connect', 'disconnect']) {
        provider.removeListener?.(event, changed)
      }
    }
  }, [readWallet])

  async function connect() {
    const provider = injectedWallet()
    if (!provider) {
      setNotice('未找到浏览器钱包。请启用 EIP-1193 钱包扩展后重试。')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      await readWallet(provider, 'eth_requestAccounts')
    } catch {
      setNotice('未完成钱包连接，请在钱包中确认后重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card stack">
      <h2>外部钱包</h2>
      {address && <code>{address}</code>}
      {address && (
        <p>{chainId === foundry.id ? '已连接本地网络 31337' : '请在钱包中切换到本地网络 31337。'}</p>
      )}
      <div className="row">
        <button type="button" onClick={connect} disabled={busy}>
          {address ? '重新连接外部钱包' : '连接外部钱包'}
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
