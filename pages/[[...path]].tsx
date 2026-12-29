import { cursor, restoreEvents } from '../packages/domain/events'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Head from 'next/head'
import { Bell } from 'lucide-react'
import { C, Dialog, Link } from '../apps/web/ui'
import { Market } from '../apps/web/Market'
import { Tasks } from '../apps/web/Tasks'
import { Extras } from '../apps/web/Extras'
import { useWalletLogin } from '../apps/web/wallet-login'
import type { Row, State } from '../packages/domain/model'
const nav = [
  ['/', '智能体市场'],
  ['/tasks', '任务大厅'],
  ['/workspace', '工作台'],
  ['/wallet', '钱包'],
  ['/bills', '账单'],
  ['/dao', 'DAO'],
  ['/community', '社区'],
]
/** 读取服务端配置，将文案入口显示名和平台登录链 ID 传给 Page。 */
export async function getServerSideProps() {
  const { isAddress, zeroAddress } = await import('viem')
  const { walletMode, platformChain } = await import('../packages/storage/platform-mode')
  const author = process.env.YD_COPY_AUTHOR
  const enabled = process.env.YD_WALLET_NETWORK === 'sepolia' && author && isAddress(author) && author !== zeroAddress
  const copyNetwork = enabled
    ? process.env.YD_SEPOLIA_REHEARSAL === 'yes' ? '独立 Anvil 演练' : 'Sepolia 测试网'
    : ''
  return { props: { copyNetwork, loginChainId: walletMode ? platformChain() : null } }
}

/** 主站可选捕获路由。copyNetwork 为空时隐藏文案入口，loginChainId 为空时进入演示。 */
export default function Page({ copyNetwork, loginChainId }: { copyNetwork: string; loginChainId: number | null }) {
  return loginChainId ? <PlatformHome networkId={loginChainId} copyNetwork={copyNetwork} /> : <Home copyNetwork={copyNetwork} />
}

/** 钱包登录入口。networkId 是目标链 ID，copyNetwork 是文案委托入口的网络显示名。 */
function PlatformHome({ networkId, copyNetwork }: { networkId: number; copyNetwork: string }) {
  const wallet = useWalletLogin('auth', networkId)
  const { setSession } = wallet
  const clearSession = useCallback(() => setSession(undefined), [setSession])
  if (wallet.signedIn && wallet.address) {
    return <Home key={wallet.address} copyNetwork={copyNetwork} walletAddress={wallet.address}
      onUnauthorized={clearSession}
      signOut={<button type="button" onClick={wallet.signOut} disabled={wallet.busy}>退出登录</button>} />
  }
  return (
    <main className="stack">
      <Head><title>YD Nexus · 钱包登录</title></Head>
      <h1>YD Nexus</h1>
      <section className="card stack">
        <h2>使用钱包登录</h2>
        {wallet.address && <code>{wallet.address}</code>}
        {wallet.address && wallet.chainId !== networkId && <p>请把钱包切换到网络 {networkId}。</p>}
        {wallet.loadingSession && <p role="status">正在检查登录状态…</p>}
        <div className="row">
          <button type="button" onClick={wallet.connect} disabled={wallet.busy || wallet.loadingSession}>连接钱包</button>
          {wallet.address && (
            <button type="button" className="primary" onClick={wallet.signIn}
              disabled={wallet.busy || wallet.loadingSession || wallet.chainId !== networkId}>签名登录</button>
          )}
          {wallet.session && <button type="button" onClick={wallet.signOut} disabled={wallet.busy}>退出登录</button>}
        </div>
        {wallet.notice && <p role="status">{wallet.notice}</p>}
      </section>
    </main>
  )
}

// send 用此异常通知主站清除本地登录状态。
class SessionExpired extends Error {}

/** 渲染主站内容。copyNetwork 控制文案入口，walletAddress 绑定请求身份，onUnauthorized 处理会话失效，signOut 为退出控件。 */
function Home({ copyNetwork, walletAddress, onUnauthorized, signOut }: {
  copyNetwork: string
  walletAddress?: string
  onUnauthorized?: () => void
  signOut?: ReactNode
}) {
  const [s, set] = useState<State>(),
    [path, route] = useState('/'),
    [modal, open] = useState<Row>(),
    [msg, notify] = useState(''),
    [busy, lock] = useState(false),
    [offline, fail] = useState(false)
  const timer = useRef<any>(null),
    pending = useRef(false),
    epoch = useRef(0),
    lastState = useRef<State | undefined>(undefined)
  /** 显示短提示 m，并从本次调用重算关闭时间。 */
  function toast(m: string) {
    notify(m)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => notify(''), 3600)
  }
  /** 打开标题为 title、内容为 content 的弹窗，confirm 是确认回调。 */
  function show(title: string, content: ReactNode, confirm?: () => void) {
    open({ title, content, confirm, user: s?.me, generation: s?.generation })
  }
  /** 更新站内路径 url，并记录离开页面时的滚动位置。 */
  function go(url: string) {
    open(undefined)
    history.replaceState({ y: scrollY }, '')
    history.pushState({}, '', url)
    route(url)
    window.scrollTo(0, 0)
  }
  /** 提交动作 op 与载荷 data，成功后可跳转到传入的 url 或响应指定的路径。 */
  async function act(op: string, data: Row = {}, url?: string) {
    if (pending.current) return
    pending.current = true
    epoch.current++
    lock(true)
    try {
      const result = await send(op, data, s, '', walletAddress)
      lastState.current = result.state
      set(result.state)
      if (result.message) toast(result.message)
      if (url || result.url) go(url || result.url)
      return result
    } catch (e: any) {
      if (e instanceof SessionExpired) onUnauthorized?.()
      else toast(e.message)
    } finally {
      lock(false)
      pending.current = false
    }
  }
  useEffect(() => {
    route(location.pathname + location.search)
    // 浏览器后退或前进时恢复内部路径及滚动位置。
    const back = () => {
      route(location.pathname + location.search)
      open(undefined)
      requestAnimationFrame(() => window.scrollTo(0, history.state?.y || 0))
    }
    addEventListener('popstate', back)
    let alive = true,
      loading = false
    /** 轮询主 API 的状态，按当前任务发送事件游标并合并增量事件。 */
    async function poll() {
      if (!alive || loading || pending.current) return
      loading = true
      try {
        const version = epoch.current
        const previous = lastState.current
        const active = /^\/tasks\/([^/]+)/.exec(location.pathname)?.[1] || ''
        let x = await send('state', {}, undefined, cursor(previous, active), walletAddress)
        if (!restoreEvents(x.state, previous)) x = await send('state', {}, undefined, '', walletAddress)
        if (alive && !pending.current && version === epoch.current) {
          if (
            !previous ||
            x.state.rev >= previous.rev ||
            previous.generation !== x.state.generation ||
            previous.me !== x.state.me
          ) {
            lastState.current = x.state
            set(x.state)
          }
          fail(false)
        }
      } catch (error) {
        if (!alive) return
        if (error instanceof SessionExpired) onUnauthorized?.()
        else fail(true)
      } finally {
        loading = false
      }
    }
    poll()
    const interval = setInterval(poll, 850)
    return () => {
      alive = false
      clearInterval(interval)
      removeEventListener('popstate', back)
    }
  }, [onUnauthorized, walletAddress])
  useEffect(() => {
    open((current) =>
      current?.user === s?.me && current?.generation === s?.generation ? current : undefined,
    )
  }, [s?.me, s?.generation])
  if (!s)
    return (
      <main>
        <h1>YD Nexus</h1>
        <div className="skeleton">{offline ? '本机服务连接失败，正在重连…' : walletAddress ? '正在读取账号…' : '正在读取演示环境…'}</div>
      </main>
    )
  const [, area, id, view] = path.split('?')[0].split('/'),
    u = s.users.find((x) => x.id === s.me)!,
    active =
      (
        {
          agents: '',
          office: 'workspace',
          workflows: 'workspace',
          ops: 'workspace',
          creators: 'community',
          me: 'workspace',
        } as Row
      )[area] ?? area
  const count = s.notes.filter((n) => !n.read).length
  return (
    <C.Provider value={{ s, u, path, id, view, go, act, busy, show, toast }}>
      <Head>
        <title>YD Nexus · 智能体任务分发平台</title>
        <link rel="icon" href="/logo.svg" />
      </Head>
      <header>
        <div className="bar">
          <Link cls="brand" to="/">
            <img src="/logo.svg" alt="" />
            YD Nexus
          </Link>
          <nav>
            {nav.map(([url, label]) => (
              <Link key={url} to={url} cls={url === '/' + active ? 'active' : ''}>
                {label}
              </Link>
            ))}
          </nav>
          <div className="row">
            <Link cls="btn bell" to="/notifications">
              <Bell size={16} aria-label="消息中心" />
              {!!count && <b>{count}</b>}
            </Link>
            <span className="tag">{walletAddress ? '钱包账户' : s.mode === 'SIM' ? '演示环境' : '本机 EVM'}</span>
            <Link cls="pill" to="/me">
              {!walletAddress && u.name === '发布者' ? '演示账户' : u.name}
            </Link>
            {signOut}
          </div>
        </div>
      </header>
      <main className="stack">
        {s.confirming && <div className="info">本机链交易等待确认，完成后自动更新</div>}
        {offline && <div className="well warn">与本机服务断开，正在恢复…</div>}
        <div key={path + s.me + s.generation} className="stack">
          {!area ? <Market copyNetwork={copyNetwork} /> : area === 'tasks' ? <Tasks copyNetwork={copyNetwork} /> : <Extras />}
        </div>
      </main>
      {modal && modal.user === s.me && modal?.generation === s.generation && (
        <Dialog data={modal} close={() => open(undefined)} />
      )}{' '}
      {(msg || busy) && (
        <div role="status" className="toast">
          {busy ? '处理中，请稍候…' : msg}
        </div>
      )}
    </C.Provider>
  )
}
/** 请求 /api/[op]。op 为动作名，data 为载荷，state 提供写入上下文，after 是读事件游标，walletAddress 是登录地址。 */
async function send(op: string, data: Row, state?: State, after = '', walletAddress?: string): Promise<Row> {
  const task = state?.tasks.find((t) => t.id === data.id)
  const body = task
    ? { ...data, expectedVersion: op === 'save' ? (data.version ?? 1) : (task.version ?? 1) }
    : data
  const init: RequestInit = state
    ? {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': crypto.randomUUID(),
          'x-yd-context': state.me + '/' + state.generation,
        },
        body: JSON.stringify(body),
      }
    : { cache: 'no-store', headers: after ? { 'x-yd-events': after } : {} }
  if (walletAddress) {
    const headers = new Headers(init.headers)
    headers.set('x-yd-wallet', walletAddress)
    init.headers = headers
  }
  // 仅传输失败时用原键重试，避免丢响应导致第二次购买。
  async function request() {
    const response = await fetch('/api/' + op, init)
    if (walletAddress && response.status === 401) throw new SessionExpired()
    const x = await response.json()
    if (walletAddress && response.ok && x.state?.address !== walletAddress) throw new SessionExpired()
    if (!response.ok) throw Error(x.message || '请求未完成')
    return x
  }
  try {
    return await request()
  } catch (error) {
    if (!state || op === 'probe' || !(error instanceof TypeError)) throw error
    await new Promise((ok) => setTimeout(ok, 350))
    return request()
  }
}
