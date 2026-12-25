import { copyPrefix } from '../../packages/agent-sdk/copy-order'
import { useEffect, useMemo, useState } from 'react'
import {
  createPublicClient,
  createWalletClient,
  custom,
  erc20Abi,
  formatUnits,
  getAddress,
  isAddress,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { sepolia } from 'viem/chains'
import { taskEscrowAbi as abi } from '../../packages/chain/task-escrow'

// 托管网络地址集。token 为 YD，usd 为 MockUSDC，copyAuthor 为可选的文案作者钱包。
export type TaskNetwork = { copyAuthor?: Address; escrow: Address; token: Address; usd: Address }
type Snapshot = TaskNetwork & { address: Address; networkBlock: string; blockHash: Hex }
type Provider = Parameters<typeof custom>[0]

type Order = {
  id: bigint
  author: Address
  deadline: bigint
  expired: boolean
  state: number
  token: Address
  amount: bigint
  title: string
}

const historyPageSize = 10

/** 外部钱包托管面板。owner 为发单钱包，network 为合约地址集，provider 为钱包，snapshot 读取平台快照，copyOnly 锁定文案模式。 */
export function TaskWallet({
  owner,
  network,
  provider,
  snapshot,
  copyOnly = false,
}: {
  copyOnly?: boolean
  owner: Address
  network: TaskNetwork
  provider: Provider
  snapshot: () => Promise<Snapshot>
}) {
  const { escrow, token, usd } = network
  const client = useMemo(
    () => createPublicClient({ chain: sepolia, transport: custom(provider), cacheTime: 0 }),
    [provider],
  )
  const [copy, setCopy] = useState(copyOnly)
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState(copyOnly ? network.copyAuthor ?? '' : '')
  const [amount, setAmount] = useState(copyOnly ? '1' : '')
  const [minutes, setMinutes] = useState('60')
  const [asset, setAsset] = useState('YD')
  const [selected, setSelected] = useState<bigint>()
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [order, setOrder] = useState<Order & { count: bigint; block: bigint; balances?: bigint[] }>()
  const [historyOffset, setHistoryOffset] = useState(0n)
  const [history, setHistory] = useState<{ orders: Order[]; hasOlder: boolean }>()
  const copyAuthor = network.copyAuthor

  useEffect(() => {
    if (pending) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    // 以同一区块读取订单历史、当前订单和余额，避免不同高度的数据互相矛盾。
    async function load() {
      try {
        const block = await client.getBlock()
        const contract = { address: escrow, abi, blockNumber: block.number }
        const count = await client.readContract({ ...contract, functionName: 'count', args: [owner] })
        /** 读取发单地址 owner 名下编号 id 的链上委托，并计算是否已到期。 */
        async function readOrder(id: bigint): Promise<Order> {
          const [author, deadline, state, token, amount, title] = await client.readContract({
            ...contract,
            functionName: 'tasks',
            args: [owner, id],
          })
          return { id, author, deadline, state, token, amount, title, expired: block.timestamp >= deadline }
        }
        let current: Order | undefined
        if (copyOnly) {
          const top = count - historyOffset
          const size = top > 0n ? Number(top > BigInt(historyPageSize) ? BigInt(historyPageSize) : top) : 0
          const tasks = await Promise.all(Array.from({ length: size }, (_, i) => readOrder(top - BigInt(i))))
          const orders = tasks.filter(task =>
            task.state !== 0 && task.author === copyAuthor && task.token === token &&
            task.amount === 1n && task.title.startsWith(copyPrefix),
          )
          if (active) setHistory({ orders, hasOlder: top > BigInt(historyPageSize) })
          current = orders.find(task => task.id === selected) ?? orders[0]
        } else {
          const id = selected ?? count
          if (id > 0n) current = await readOrder(id)
        }
        if (current) {
          const { author, token } = current
          // 用同一区块的余额和任务状态对账。余额 RPC 故障不能阻止退款。
          const balances = await Promise.all(
            [owner, author].map((account) =>
              client.readContract({
                address: token,
                abi: erc20Abi,
                blockNumber: block.number,
                functionName: 'balanceOf',
                args: [account],
              }),
            ),
          ).catch(() => undefined)
          if (active)
            setOrder({
              block: block.number,
              balances,
              ...current,
              count,
            })
        } else if (active) setOrder(undefined)
        if (active) setError('')
      } catch {
        if (active) setError('暂时无法读取托管任务，正在重试。')
      }
      if (active) timer = setTimeout(load, 8000)
    }
    void load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [client, escrow, owner, selected, pending, copyOnly, copyAuthor, token, historyOffset])

  const copyId =
    order &&
    order.author === network.copyAuthor &&
    order.token === token &&
    order.amount === 1n &&
    order.title.startsWith(copyPrefix)
      ? order.id.toString()
      : undefined
  const closed = order?.state !== 1 || order.expired
  const [delivery, setDelivery] = useState<{ id: string; text: string; model: string }>()
  const [failure, setFailure] = useState('')
  const [attempt, setAttempt] = useState(0)
  const delivered = copyId && delivery?.id === copyId ? delivery : undefined
  useEffect(() => {
    if (!copyId || delivered) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    // 轮询文案交付接口；关闭的订单只尝试读取已有成稿。
    async function load() {
      setFailure('')
      try {
        const response = await fetch('/api/wallet/copy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ owner, id: copyId, readOnly: closed }),
          signal: controller.signal,
        })
        const data = await response.json()
        if (controller.signal.aborted) return
        if (data.closed) {
          setFailure('订单已到期或结算，未生成文案。')
          return
        }
        if (response.status === 202) {
          timer = setTimeout(load, 3000)
          return
        }
        if (!response.ok || !data.text) throw Error(data.message || '没有收到文案')
        setDelivery({ id: String(copyId), model: data.model, text: data.text })
      } catch (e) {
        if (!controller.signal.aborted) setFailure(e instanceof Error ? e.message : '未能读取交付')
      }
    }
    if (attempt && !closed) timer = setTimeout(load, 300)
    else void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [copyId, owner, attempt, closed, delivered])

  /** action 选择发单、验收或退款。各交易写入 contracts/TaskEscrow.sol 对应方法。 */
  async function submit(action: 'post' | 'accept' | 'refund') {
    setPending(true)
    setMessage('')
    try {
      const wallet = createWalletClient({ account: owner, chain: sepolia, transport: custom(provider) })
      /** 把钱包节点与 /api/wallet/balance 的账户、部署及区块基准对齐。 */
      async function check() {
        const s = await snapshot()
        if (
          s.address !== owner ||
          s.escrow !== escrow ||
          s.token !== token ||
          s.usd !== usd ||
          (await client.getChainId()) !== sepolia.id ||
          (await wallet.getAddresses())[0] !== owner ||
          (await client.getBlock({ blockNumber: BigInt(s.networkBlock) })).hash !== s.blockHash
        )
          throw Error('钱包、登录账户或链上部署已变化，请重新连接。')
      }
      /** 等待钱包返回的交易哈希 hash 入块并检查执行结果。 */
      async function confirm(hash: Hex) {
        setMessage('等待链上确认 ' + hash)
        const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180000 })
        if (receipt.status !== 'success') throw Error('交易未成功，请核对任务状态。')
        setMessage('链上已确认 ' + hash)
      }
      const contract = { address: escrow, abi }
      await check()
      if (action === 'post') {
        if (!isAddress(author) || [owner, escrow, zeroAddress].includes(getAddress(author)))
          throw Error('请填写有效的其他作者地址。')
        const taskTitle = (copy ? copyPrefix : '') + title.trim()
        if (copy && (author !== network.copyAuthor || asset !== 'YD' || amount !== '1'))
          throw Error('请重新选择文案 Agent')
        if (!title.trim() || new TextEncoder().encode(taskTitle).length > 180)
          throw Error('标题须为 1 至 180 字节。')
        const yd = asset === 'YD'
        if (!(yd ? /^\d+$/ : /^\d+(\.\d{1,6})?$/).test(amount))
          throw Error('YD 只支持整数，MockUSDC 最多六位小数。')
        const value = parseUnits(amount, yd ? 0 : 6)
        if (value <= 0n) throw Error('金额必须大于零。')
        const currency = yd ? token : usd
        const erc = { address: currency, abi: erc20Abi }
        if ((await client.readContract({ ...erc, functionName: 'balanceOf', args: [owner] })) < value)
          throw Error(asset + ' 余额不足。')
        const id =
          (await client.readContract({ ...contract, functionName: 'count', args: [owner] })) + 1n
        if (
          (await client.readContract({ ...erc, functionName: 'allowance', args: [owner, escrow] })) !==
          value
        ) {
          await confirm(
            await wallet.writeContract({ ...erc, functionName: 'approve', args: [escrow, value] }),
          )
          await check()
        }
        await confirm(
          await wallet.writeContract({
            ...contract,
            functionName: 'post',
            args: [id, author, currency, value, BigInt(minutes) * 60n, taskTitle],
          }),
        )
        setHistoryOffset(0n)
        setSelected(id)
        setTitle('')
        if (!copy) setAmount('')
      } else if (order) {
        if (action === 'accept' && copyId && !delivered) throw Error('请等待文案交付')
        const hash =
          action === 'accept'
            ? await wallet.writeContract({ ...contract, functionName: 'accept', args: [order.id] })
            : await wallet.writeContract({
                ...contract,
                functionName: 'refund',
                args: [owner, order.id],
              })
        await confirm(hash)
        setOrder(undefined)
      }
    } catch (e) {
      setMessage((old) =>
        old.startsWith('等待链上确认')
          ? old + '，请核查钱包记录后再操作。'
          : e instanceof Error && e.message.length < 100
            ? e.message
            : '操作未完成，请检查钱包交易和授权记录。',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="stack">
      <h2>{copyOnly ? 'AI 文案 Agent · 1 YD' : '定向任务托管'}</h2>
      <p>标题会公开上链。先授权本单金额，再确认托管。到期前验收付款，到期后可申请全额退款。</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void submit('post')
        }}
      >
        {!copyOnly && network.copyAuthor && (
          <button
            type="button"
            disabled={pending}
            aria-pressed={copy}
            onClick={() => {
              setAuthor(copy ? '' : network.copyAuthor!)
              setAmount(copy ? '' : '1')
              setAsset('YD')
              setCopy(!copy)
            }}
          >
            {copy ? '切回普通任务' : '使用 AI 文案 Agent · 1 YD'}
          </button>
        )}
        <label>
          {copy ? '文案需求（公开上链，托管后自动生成）' : '任务标题'}
          <input required value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          作者钱包地址
          <input
            required
            readOnly={copy}
            value={author}
            onChange={(e) => setAuthor(e.target.value.trim())}
          />
        </label>
        <div className="row">
          <label>
            支付币种
            <select disabled={copy} value={asset} onChange={(e) => setAsset(e.target.value)}>
              <option>YD</option>
              <option>MockUSDC</option>
            </select>
          </label>
          <label>
            托管金额
            <input
              required
              inputMode="decimal"
              readOnly={copy}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            验收期限（分钟）
            <input
              required
              type="number"
              min="1"
              max="43200"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </label>
        </div>
        <button disabled={pending} type="submit">
          {copyOnly ? '用 1 YD 下单托管' : '发单并托管'}
        </button>
      </form>
      {message && (
        <p role="status" style={{ overflowWrap: 'anywhere' }}>
          {message}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {copyOnly && (
        <section className="card stack" aria-label="文案订单历史">
          <h3>文案订单历史</h3>
          {!history ? (
            <p role="status">正在读取链上订单…</p>
          ) : (
            <>
              {history.orders.length === 0 && <p>本页没有 YD 文案订单。</p>}
              {history.orders.map(task => (
                <button
                  key={task.id.toString()}
                  type="button"
                  aria-pressed={order?.id === task.id}
                  disabled={pending}
                  onClick={() => {
                    if (order?.id === task.id) return
                    setOrder(undefined)
                    setFailure('')
                    setSelected(task.id)
                  }}
                >
                  #{task.id.toString()} · {task.title.slice(copyPrefix.length)} ·{' '}
                  {task.state === 1 ? (task.expired ? '待退款' : '待验收') : task.state === 2 ? '已付款' : '已退款'}
                </button>
              ))}
              {(historyOffset > 0n || history.hasOlder) && (
                <div className="row">
                  <button type="button" disabled={pending || historyOffset === 0n} onClick={() => {
                    setOrder(undefined)
                    setHistory(undefined)
                    setSelected(undefined)
                    setHistoryOffset(historyOffset - BigInt(historyPageSize))
                  }}>较新订单</button>
                  <button type="button" disabled={pending || !history.hasOlder} onClick={() => {
                    setOrder(undefined)
                    setHistory(undefined)
                    setSelected(undefined)
                    setHistoryOffset(historyOffset + BigInt(historyPageSize))
                  }}>较早订单</button>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {order && (
        <div className="card stack">
          <h3>
            我的任务 #{order.id.toString()} · {order.title}
          </h3>
          <p>
            {formatUnits(order.amount, order.token === token ? 0 : 6)}{' '}
            {order.token === token ? 'YD' : 'MockUSDC'} ·{' '}
            {['', '托管中', '已付款', '已退款'][order.state]}
          </p>
          <code>作者 {order.author}</code>
          {order.balances && (
            <p>
              区块 {order.block.toString()} · 发单人余额{' '}
              {formatUnits(order.balances[0], order.token === token ? 0 : 6)} · 作者余额{' '}
              {formatUnits(order.balances[1], order.token === token ? 0 : 6)}{' '}
              {order.token === token ? 'YD' : 'MockUSDC'}
            </p>
          )}
          <p>截止时间 {new Date(Number(order.deadline) * 1000).toLocaleString()}</p>
          {copyId && (
            <section className="stack">
              <h3>AI 文案交付</h3>
              {delivered ? (
                <>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{delivered.text}</p>
                  <small>本机模型 {delivered.model}</small>
                </>
              ) : failure ? (
                <>
                  <p role="alert">{closed ? '订单已截止，未读取到交付。' : failure}</p>
                  {!closed && (
                    <button
                      type="button"
                      disabled={pending || !!error}
                      onClick={() => {
                        setFailure('')
                        setAttempt((n) => n + 1)
                      }}
                    >
                      重试交付
                    </button>
                  )}
                </>
              ) : (
                <p role="status">正在核验托管并读取文案…</p>
              )}
            </section>
          )}
          {copyId && order.state === 1 && order.expired && <p>验收已超时，可退回全部 1 YD。</p>}
          {order.state === 1 && (!copyOnly || copyId) && (
            <button
              type="button"
              disabled={pending || !!error || (!!copyId && !delivered && !order.expired)}
              onClick={() => void submit(order.expired ? 'refund' : 'accept')}
            >
              {order.expired ? '超时退款' : '验收并付款'}
            </button>
          )}
          {!copyOnly && <div className="row">
            <button
              type="button"
              disabled={pending || order.id <= 1n}
              onClick={() => setSelected(order.id - 1n)}
            >
              上一单
            </button>
            <button
              type="button"
              disabled={pending || order.id >= order.count}
              onClick={() => setSelected(order.id + 1n)}
            >
              下一单
            </button>
          </div>}
        </div>
      )}
    </section>
  )
}
