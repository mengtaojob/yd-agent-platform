import { useEffect, useRef, useState, type ReactNode } from 'react'
import Head from 'next/head'
import { Bell } from 'lucide-react'
import { C, Dialog, Link } from '../apps/web/ui'
import { Market } from '../apps/web/Market'
import { Tasks } from '../apps/web/Tasks'
import { Extras } from '../apps/web/Extras'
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
export default function Home() {
  const [s, set] = useState<State>(),
    [path, route] = useState('/'),
    [modal, open] = useState<Row>(),
    [msg, notify] = useState(''),
    [busy, lock] = useState(false),
    [offline, fail] = useState(false)
  const timer = useRef<any>(null),
    pending = useRef(false)
  function toast(m: string) {
    notify(m)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => notify(''), 3600)
  }
  function show(title: string, content: ReactNode, confirm?: () => void) {
    open({ title, content, confirm })
  }
  function go(url: string) {
    open(undefined)
    history.replaceState({ y: scrollY }, '')
    history.pushState({}, '', url)
    route(url)
    window.scrollTo(0, 0)
  }
  async function act(op: string, data: Row = {}, url?: string) {
    if (pending.current) return
    pending.current = true
    lock(true)
    try {
      const result = await send(op, data)
      set(result.state)
      if (result.message) toast(result.message)
      if (url || result.url) go(url || result.url)
      return result
    } catch (e: any) {
      toast(e.message)
    } finally {
      lock(false)
      pending.current = false
    }
  }
  useEffect(() => {
    route(location.pathname + location.search)
    const back = () => {
      route(location.pathname + location.search)
      open(undefined)
      requestAnimationFrame(() => window.scrollTo(0, history.state?.y || 0))
    }
    addEventListener('popstate', back)
    let alive = true,
      loading = false
    async function poll() {
      if (!alive || loading || pending.current) return
      loading = true
      try {
        const x = await send('state', {})
        if (alive && !pending.current) {
          set((prev) =>
            !prev || x.state.rev >= prev.rev || prev.scene !== x.state.scene || prev.me !== x.state.me
              ? x.state
              : prev,
          )
          fail(false)
        }
      } catch {
        fail(true)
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
  }, [])
  if (!s)
    return (
      <main>
        <h1>YD Nexus</h1>
        <div className="skeleton">{offline ? '本机服务连接失败，正在重连…' : '正在读取演示环境…'}</div>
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
            <span className="tag">{s.mode === 'SIM' ? '演示环境' : '本机 EVM'}</span>
            <Link cls="pill" to="/me">
              {u.name === '发布者' ? '演示账户' : u.name}
            </Link>
          </div>
        </div>
      </header>
      <main className="stack">
        {s.confirming && <div className="info">本机链交易等待确认，完成后自动更新</div>}
        {offline && <div className="well warn">与本机服务断开，正在恢复…</div>}
        <div key={path + s.me + s.scene} className="stack">
          {!area ? <Market /> : area === 'tasks' ? <Tasks /> : <Extras />}
        </div>
      </main>
      {modal && <Dialog data={modal} close={() => open(undefined)} />}{' '}
      {(msg || busy) && (
        <div role="status" className="toast">
          {busy ? '处理中，请稍候…' : msg}
        </div>
      )}
    </C.Provider>
  )
}
async function send(op: string, data: Row): Promise<Row> {
  const response = await fetch(
    '/api/' + op,
    op === 'state'
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
          body: JSON.stringify(data),
        },
  )
  const x = await response.json()
  if (!response.ok) throw Error(x.message)
  return x
}
