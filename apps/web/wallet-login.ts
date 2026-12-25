import { useCallback, useEffect, useRef, useState } from 'react'
import { getAddress, isAddress, stringToHex, type Address } from 'viem'

// 浏览器注入的钱包接口，method 为 RPC 名，params 为对应参数，event 为连接或账户事件。
type Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
  on?(event: string, listener: () => void): void
  removeListener?(event: string, listener: () => void): void
}

/** 从浏览器读取注入的 EIP-1193 钱包。 */
export function injectedWallet() {
  return (window as Window & { ethereum?: Provider }).ethereum
}

/** 请求 /api 下的 namespace 和 action；有 data 时以 JSON POST 发送，否则用 GET。 */
export async function requestWallet(namespace: 'auth' | 'wallet', action: string, data?: object) {
  const response = await fetch('/api/' + namespace + '/' + action, data && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.message)
  return result
}

/** 管理钱包与登录会话。namespace 区分平台和预览接口，networkId 指定链，copyOnly 标记文案预览用途。 */
export function useWalletLogin(namespace: 'auth' | 'wallet', networkId: number, copyOnly = false) {
  const [address, setAddress] = useState<Address>()
  const [chainId, setChainId] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [session, setSession] = useState<Address>()
  const connection = useRef(0)
  const [needsSignature, setNeedsSignature] = useState(false)
  const [loadingSession, setLoadingSession] = useState(true)
  const revocation = useRef<Promise<unknown>>(Promise.resolve())
  const signedIn = !!address && chainId === networkId && session === address && !needsSignature

  // provider 是当前钱包，accountsMethod 决定静默读账户或弹出连接授权。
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
    // 主站切换账户时先注销旧会话，再刷新本地钱包状态。
    const accountChanged = () => {
      if (namespace === 'auth') {
        setNeedsSignature(true)
        revocation.current = revocation.current.then(async () => {
          await requestWallet(namespace, 'logout', {})
          setSession(undefined)
        }).catch(() => setNotice('旧会话暂时无法退出，请重新签名。'))
      }
      changed()
    }
    changed()
    provider.on?.('accountsChanged', accountChanged)
    for (const event of ['chainChanged', 'connect', 'disconnect']) {
      provider.on?.(event, changed)
    }
    return () => {
      connection.current++
      provider.removeListener?.('accountsChanged', accountChanged)
      for (const event of ['chainChanged', 'connect', 'disconnect']) {
        provider.removeListener?.(event, changed)
      }
    }
  }, [namespace, readWallet])

  useEffect(() => {
    let live = true
    void requestWallet(namespace, 'session').then(({ address }) => {
      if (live) setSession(address ?? undefined)
    }).catch(() => {
      if (live) setNotice('无法读取钱包会话，请重试。')
    }).finally(() => { if (live) setLoadingSession(false) })
    return () => { live = false }
  }, [namespace])

  /** 请求连接权限并读取当前钱包的账户和链 ID。 */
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

  /** 申请挑战并使用 personal_sign 签名，随后用签名换取服务端会话。 */
  async function signIn() {
    const provider = injectedWallet()
    if (!provider || !address || chainId !== networkId) return
    const connectedAt = connection.current
    setBusy(true)
    setNotice('')
    try {
      await revocation.current
      if (connectedAt !== connection.current) throw Error('钱包账户或网络已切换，请重新登录。')
      const { message } = await requestWallet(namespace, 'challenge', { address, chainId, copyOnly })
      if (connectedAt !== connection.current) throw Error('钱包账户或网络已切换，请重新登录。')
      let signature: unknown
      try {
        signature = await provider.request({ method: 'personal_sign', params: [stringToHex(message), address] })
      } catch {
        throw Error('签名未完成，请在钱包中确认签名。')
      }
      if (connectedAt !== connection.current) throw Error('钱包账户或网络已切换，请重新登录。')
      if (typeof signature !== 'string') throw Error('钱包未返回有效签名。')
      const result = await requestWallet(namespace, 'login', { signature })
      if (namespace === 'auth' && connectedAt !== connection.current) {
        await requestWallet(namespace, 'logout', {})
        throw Error('钱包账户或网络已切换，请重新登录。')
      }
      setSession(result.address)
      setNeedsSignature(false)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '钱包登录失败。')
    } finally {
      setBusy(false)
    }
  }

  /** 撤销当前认证会话并清除前端登录地址。 */
  async function signOut() {
    setBusy(true)
    setNotice('')
    if (namespace === 'auth') setNeedsSignature(true)
    try {
      await revocation.current
      await requestWallet(namespace, 'logout', {})
      setSession(undefined)
    } catch {
      setNotice('退出钱包登录失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return { address, chainId, session, setSession, busy, setBusy, notice, setNotice, signedIn,
    connection, loadingSession, connect, signIn, signOut }
}
