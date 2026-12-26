import { useEffect, useState } from 'react'
import { createPublicClient, createWalletClient, custom, erc20Abi, type Address, type Hex } from 'viem'
import { sepolia } from 'viem/chains'
import {
  platformTaskAmount, platformTaskLabel, taskEscrowAbi,
  type ChainTask, type ChainTaskNetwork,
} from '../../packages/chain/task-escrow'
import { injectedWallet } from './wallet-login'
import { Link, useUI } from './ui'

const route = '/tasks/onchain'
/** 将链上任务 task 的发单、交付及结算状态映射到界面文案。 */
const status = (task: ChainTask) =>
  task.result === 'paid' ? '已付款' : task.result === 'refunded' ? '已退款' :
    task.delivery ? '待验收' : task.postHash ? '已托管' : '草稿'

type TaskResponse = { task: ChainTask; network?: ChainTaskNetwork; warning?: string }
/** 请求平台托管接口。owner 为当前登录地址，id 为平台任务号，data 为可选写入载荷。 */
async function request(owner: Address, id?: string, data?: object) {
  const response = await fetch('/api/platform-escrow' + (id ? '?id=' + encodeURIComponent(id) : ''), {
    headers: { 'x-yd-wallet': owner, 'content-type': 'application/json' },
    ...(data ? { method: 'POST', body: JSON.stringify({ ...data, id }) } : {}),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || response.status === 202) throw Error(result.message || '请求未完成，请重试。')
  return result
}

/** 主站链上托管工作台。taskId 有值时读取具体任务，否则展示任务列表与创建入口。 */
export function PlatformTasks({ taskId }: { taskId: string }) {
  const { s, go } = useUI()
  const owner = s.address as Address
  const [data, setData] = useState<TaskResponse>()
  const [list, setList] = useState<ChainTask[]>()
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [brief, setBrief] = useState('')
  const [minutes, setMinutes] = useState('60')
  const [delivery, setDelivery] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [readError, setReadError] = useState('')
  const hashKey = 'yd-platform-escrow:' + owner + ':' + taskId
  const [hash, setHash] = useState(() => localStorage.getItem(hashKey) || '')
  const task = data?.task
  const network = data?.network
  const isOwner = task?.owner === owner
  const expired = !!(task?.deadline && network && network.timestamp >= task.deadline)

  useEffect(() => {
    const normalized = hash.toLowerCase()
    if (normalized && (normalized === task?.postHash || normalized === task?.settleHash)) {
      if (localStorage.getItem(hashKey)?.toLowerCase() === normalized) localStorage.removeItem(hashKey)
      setHash('')
    }
  }, [hash, hashKey, task?.postHash, task?.settleHash])

  useEffect(() => {
    if (pending) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    /** 定时刷新当前任务或列表，并同步 /api/platform-escrow 返回的网络快照。 */
    async function refresh() {
      try {
        const result = await request(owner, taskId)
        if (active) {
          if (taskId) setData(result)
          else setList(result.tasks)
          setReadError('')
        }
      } catch (error) {
        if (active) {
          setData(undefined)
          setList(undefined)
          setReadError(error instanceof Error ? error.message : '读取失败。')
        }
      }
      if (active) timer = setTimeout(refresh, 6000)
    }
    void refresh()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [owner, taskId, pending])

  /** 执行异步界面操作 action，并统一处理加载和错误状态。 */
  async function run(action: () => Promise<void>) {
    if (pending) return
    setPending(true)
    setMessage('')
    try {
      await action()
    } catch (error) {
      const detail = error instanceof Error ? error.message : ''
      setMessage(detail.length > 160 ? '操作未完成，请检查钱包活动及链上状态。' : detail || '操作未完成。')
    } finally {
      setPending(false)
    }
  }

  /** 把链上交易 txHash 提交给平台确认接口，更新当前任务。 */
  async function sync(txHash: string) {
    await request(owner, taskId, { action: 'confirm', hash: txHash.trim() })
    localStorage.removeItem(hashKey)
    setHash('')
    setMessage('链上交易已确认。')
  }

  /** action 选择托管、验收付款或超期退款，并由连接的钱包提交。 */
  async function transact(action: 'post' | 'accept' | 'refund') {
    const provider = injectedWallet()
    if (!task || !provider || !isOwner) throw Error('请连接发单钱包。')
    const client = createPublicClient({ chain: sepolia, transport: custom(provider) })
    const wallet = createWalletClient({ account: owner, chain: sepolia, transport: custom(provider) })
    const live: TaskResponse = action === 'post'
      ? await request(owner, taskId, { action: 'prepare' })
      : await request(owner, taskId)
    const chain = live.network
    if (!chain) throw Error('暂时无法核对 Sepolia 部署。')
    const chainState = live.task
    const contract = { address: chain.escrow, abi: taskEscrowAbi }
    /** 用服务端返回的网络快照 snapshot 核对钱包账户、网络及区块哈希。 */
    async function check(snapshot: ChainTaskNetwork) {
      if (snapshot.escrow !== task!.escrow || snapshot.token !== task!.token ||
          await client.getChainId() !== sepolia.id || (await wallet.getAddresses())[0] !== owner ||
          (await client.getBlock({ blockNumber: BigInt(snapshot.block) })).hash !== snapshot.blockHash) {
        throw Error('钱包地址或网络已变化，请核对后重试。')
      }
    }
    await check(chain)
    let submitted: Hex
    if (action === 'post') {
      if (!chainState.preparedId || chainState.postHash) throw Error('已托管，请刷新任务。')
      const token = { address: chain.token, abi: erc20Abi }
      if ((await client.readContract({ ...token, functionName: 'balanceOf', args: [owner] })) < platformTaskAmount) {
        throw Error('余额不足，需要 1 YD 测试币。')
      }
      if ((await client.readContract({ ...token, functionName: 'allowance', args: [owner, chain.escrow] })) !== platformTaskAmount) {
        const approval = await wallet.writeContract({ ...token, functionName: 'approve', args: [chain.escrow, platformTaskAmount] })
        const receipt = await client.waitForTransactionReceipt({ hash: approval, timeout: 180000 })
        if (receipt.status !== 'success') throw Error('YD 授权失败。')
        await check(chain)
      }
      submitted = await wallet.writeContract({
        ...contract, functionName: 'post',
        args: [BigInt(chainState.preparedId), chainState.author, chain.token, platformTaskAmount,
          BigInt(chainState.minutes) * 60n, platformTaskLabel(chainState.id)],
      })
    } else {
      if (chainState.result || !chainState.orderId || !chainState.deadline) throw Error('请刷新后核对订单状态。')
      const id = BigInt(chainState.orderId)
      if (action === 'accept') {
        if (!chainState.delivery || chain.timestamp >= chainState.deadline) throw Error('尚未交付或任务已到期。')
        submitted = await wallet.writeContract({ ...contract, functionName: 'accept', args: [id] })
      } else {
        if (chain.timestamp < chainState.deadline) throw Error('任务尚未到期。')
        submitted = await wallet.writeContract({ ...contract, functionName: 'refund', args: [owner, id] })
      }
    }
    localStorage.setItem(hashKey, submitted)
    setHash(submitted)
    setMessage('等待链上确认…')
    const receipt = await client.waitForTransactionReceipt({
      hash: submitted, confirmations: chain.rehearsal ? 1 : 2, timeout: 180000,
    })
    if (receipt.status !== 'success') {
      localStorage.removeItem(hashKey)
      setHash('')
      throw Error('链上交易执行失败。')
    }
    await sync(receipt.transactionHash)
  }

  if (!taskId) return (
    <>
      <div className="between"><h1>Sepolia 定向任务</h1><Link to="/tasks">返回任务大厅</Link></div>
      <form className="card stack" onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          const result = await request(owner, undefined, { action: 'create', title, brief, author, minutes: Number(minutes) })
          go(route + '/' + result.task.id)
        })
      }}>
        <h2>发布任务 · 1 YD</h2>
        <label>任务标题<input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>指定作者钱包<input required value={author} onChange={(e) => setAuthor(e.target.value.trim())} /></label>
        <label>任务要求<textarea required maxLength={2000} value={brief} onChange={(e) => setBrief(e.target.value)} /></label>
        <label>验收期限（分钟）<input type="number" required min={1} max={43200} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
        <button type="submit" className="primary" disabled={pending}>创建托管草稿</button>
      </form>
      {message && <p role="status">{message}</p>}
      {readError && <p role="status">{readError}</p>}
      <section className="card stack">
        <h2>我的链上任务</h2>
        {list?.length === 0 && <p>暂无任务。</p>}
        {list?.map((item) => <Link key={item.id} to={route + '/' + item.id}>{item.title} · {status(item)}</Link>)}
      </section>
    </>
  )
  if (!task) return <><Link to={route}>返回 Sepolia 定向任务</Link><p role="status">{readError || '正在读取任务…'}</p></>
  return (
    <>
      <div className="between"><h1>{task.title}</h1><Link to={route}>返回 Sepolia 定向任务</Link></div>
      <section className="card stack">
        <h2>{status(task)} · 1 YD</h2>
        <p>发单人 <code>{task.owner}</code></p>
        <p>指定作者 <code>{task.author}</code></p>
        <p>{task.brief}</p>
        {task.deadline && <p>截止时间 {new Date(task.deadline * 1000).toLocaleString()}</p>}
        {network?.balances && <p>链上 YD 余额 · 发单人 {network.balances[0]} · 作者 {network.balances[1]} · 托管合约 {network.balances[2]}</p>}
        {task.delivery && <><h3>交付内容</h3><p>{task.delivery}</p></>}
        {data?.warning && <p role="status">{data.warning}</p>}
        {task.postHash && <p>托管交易 <code>{task.postHash}</code></p>}
        {task.settleHash && <p>结算交易 <code>{task.settleHash}</code></p>}
        {isOwner && !task.result && (
          <>
            {!task.postHash && <button type="button" className="primary" disabled={pending || !!hash || !network}
              onClick={() => void run(() => transact('post'))}>授权并托管 1 YD</button>}
            {task.postHash && !expired && task.delivery && <button type="button" className="primary"
              disabled={pending || !!hash || !network} onClick={() => void run(() => transact('accept'))}>验收付款</button>}
            {task.postHash && expired && <button type="button" className="primary"
              disabled={pending || !!hash} onClick={() => void run(() => transact('refund'))}>超时退款</button>}
            {task.postHash && !expired && !task.delivery && <p>等待作者提交交付。</p>}
            <details open={hash ? true : undefined}>
              <summary>同步已广播的交易</summary>
              <label>交易哈希<input value={hash} onChange={(e) => setHash(e.target.value.trim())} /></label>
              <button type="button" disabled={pending || !hash} onClick={() => void run(() => sync(hash))}>核对回执</button>
            </details>
          </>
        )}
        {!isOwner && task.postHash && !expired && !task.result && !task.delivery && network && (
          <form className="stack" onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              const result = await request(owner, taskId, { action: 'delivery', delivery })
              setData({ task: result.task, network })
            })
          }}>
            <label>交付内容<textarea required maxLength={4000} value={delivery} onChange={(e) => setDelivery(e.target.value)} /></label>
            <button type="submit" className="primary" disabled={pending}>提交交付</button>
          </form>
        )}
        {message && <p role="status">{message}</p>}
      </section>
    </>
  )
}
