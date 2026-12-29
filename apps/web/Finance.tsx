import { useState } from 'react'
import { type Row, money, bj, userName, dest } from '../../packages/domain/model'
import { Link, useUI, SearchBox, Tabs, Badge } from './ui'
import { ExternalWallet } from './ExternalWallet'
import { SepoliaAave } from './SepoliaAave'
import { SepoliaSwap } from './SepoliaSwap'
import { SepoliaPositions } from './SepoliaPositions'
import { SepoliaLiquidity } from './SepoliaLiquidity'
/** 钱包、账单与 DAO 的路由视图，域内操作交给 economy，测试网交易由对应钱包组件处理。 */
export function Finance() {
  const { s, u, act, show, path, id, view } = useUI(),
    [hide, toggle] = useState(false),
    [q, input] = useState(''),
    [kind, select] = useState('全部'),
    [simulate, sim] = useState(false),
    [recipient, setRecipient] = useState(''),
    [ydAmount, setYdAmount] = useState('')
  const amount = Number(ydAmount)
  const payee = s.users.find((person) => person.id === recipient && person.id !== s.me)
  // 汇总钱包概览的可用余额、普通托管、争议冻结和可领奖励。
  const mine = s.tasks.filter((t) => t.owner === s.me),
    held = mine.filter((t) => t.lockId && !t.receipt),
    frozen = held.filter((t) => t.caseId).reduce((a, t) => a + t.amount, 0),
    locked = held.reduce((a, t) => a + t.amount, 0) - frozen,
    total = u.usdc + locked + frozen,
    pending = s.rewards.filter((r) => r.status === '待领取').reduce((a, r) => a + r.amount, 0)
  const links = (
    <div className="row">
      <Link to="/wallet">钱包概览</Link>
      {s.walletAuth && <>
        <Link to="/wallet/swap">Sepolia 兑换</Link>
        <Link to="/wallet/positions">我的流动性仓位</Link>
        <Link to="/wallet/liquidity">添加流动性</Link>
        <Link to="/wallet/aave">Aave V3 存取</Link>
      </>}
      <Link to="/wallet/assets">多资产与角色</Link>
      <Link to="/wallet/rewards">YD 激励</Link>
      <Link to="/bills">全部账单</Link>
      <Link to="/me">{s.walletAuth ? '个人中心' : '切换身份'}</Link>
    </div>
  )
  const records = s.ledger.filter(
    (r) =>
      (kind === '全部' || kind === r.coin || kind === r.kind) &&
      [r.id, r.kind, r.tx].join(' ').includes(q),
  )
  const ledger = (
    <div className="card">
      <h2>资金流水</h2>
      {!hide &&
        records.slice(0, path === '/bills' ? 999 : 4).map((r) => (
          <div className="between line" key={r.seq}>
            <div>
              <b>
                {r.id} · {r.kind}
              </b>
              <div>
                <small>
                  {bj(r.at)} · {r.tx?.slice(0, 18)}
                </small>
              </div>
            </div>
            <b className="num">
              {r.to === s.me ? '+' : r.from === s.me ? '−' : '托管转出 '}
              {r.coin === 'YD' ? r.n : money(r.n)} {r.coin}
            </b>
            <button
              type="button"
              onClick={() => {
                const t = mine.find((t) => t.id === r.id) || s.tasks.find((t) => t.id === r.id)
                show(
                  '流水详情',
                  <div className="stack">
                    <code>{r.tx}</code>
                    <p>
                      {r.from} → {r.to} · {r.kind}
                    </p>
                    {r.tx?.startsWith('0x') && (
                      <a href={'/api/tx?hash=' + r.tx} target="_blank" rel="noreferrer">
                        查看本地交易
                      </a>
                    )}
                    {t && (
                      <>
                        <p>
                          {t.owner === s.me ? (
                            <>
                              本金净支出 {t.status === '已完成' ? money(t.amount) : 0} USDC · 仍托管{' '}
                              {t.lockId && !t.receipt ? money(t.amount) : 0} USDC
                            </>
                          ) : (
                            <>
                              本笔收入 {r.coin === 'YD' ? r.n : money(r.n)} {r.coin}
                            </>
                          )}
                        </p>
                        <Link to={dest(t)}>任务进度与回执</Link>
                        <Link to={'/tasks/' + t.id + '/strategy'}>托管明细</Link>
                      </>
                    )}
                  </div>,
                )
              }}
            >
              详情
            </button>
          </div>
        ))}
      {!records.length && <p>暂无匹配记录</p>}
    </div>
  )
  if (path === '/wallet/swap' && s.walletAuth) return <SepoliaSwap />
  if (path === '/wallet/positions' && s.walletAuth) return <SepoliaPositions key={s.address} />
  if (path === '/wallet/liquidity' && s.walletAuth) return <SepoliaLiquidity key={s.address} />
  if (/^\/wallet\/liquidity\/[1-9]\d{0,76}$/.test(path) && s.walletAuth)
    return <SepoliaLiquidity key={path + s.address} tokenId={BigInt(view)} />
  if (path === '/wallet/aave' && s.walletAuth) return <SepoliaAave />
  if (path === '/bills')
    return (
      <>
        <h1>资金账单</h1>
        <p>正负号表示可用余额变化。「托管转出」从已锁定的本金支付，不再扣减可用余额。</p>
        {links}
        <SearchBox value={q} set={input} placeholder="搜索任务号、凭证、类型" />
        <Tabs
          items={['全部', 'USDC', 'YD', ...new Set(s.ledger.map((r) => r.kind))]}
          val={kind}
          set={select}
        />
        {ledger}
      </>
    )
  if (path === '/dao') {
    const counts = [72, 36, 12].map((n, i) => n + Object.values(s.votes).filter((v) => v === i).length),
      sum = counts.reduce((a, b) => a + b)
    return (
      <>
        <h1>DAO 治理</h1>
        {!s.walletAuth && <p>一般提案满 100 票，截止时赞成多于反对通过。争议另选仲裁员，当事人回避。</p>}
        <div className="split">
          {!s.walletAuth && <section className="card">
            <h2>YIP-007 · 将超时重试上限从 1 次调至 2 次</h2>
            <p>截止 2026-12-20 18:00 · 仅新任务生效 · {s.resolution || '投票中'}</p>
            <b>总计 {sum} 票</b>
            <div className="chart">
              {counts.map((n, i) => (
                <i
                  key={['yes', 'no', 'abstain'][i]}
                  style={{
                    width: (n / sum) * 100 + '%',
                    background: ['#059669', '#dc2626', '#94a3b8'][i],
                  }}
                />
              ))}
            </div>
            <div className="row">
              {['赞成', '反对', '弃权'].map((v, i) => (
                <button
                  type="button"
                  key={v}
                  disabled={s.votes[s.me] != null || !!s.resolution}
                  onClick={() => show('提交治理票', 'YIP-007 · ' + v, () => act('vote', { i }))}
                >
                  {v} {counts[i]}
                </button>
              ))}
            </div>
          </section>}
          <aside className="card">
            {!s.walletAuth && <h3>治理提案 · YIP-007 · {sum} 票</h3>}
            <h2>争议仲裁</h2>
            {s.cases.map((c) => (
              <Link key={c.id} to={'/dao/cases/' + c.id}>
                {c.id} · {c.status}
              </Link>
            ))}
          </aside>
        </div>
      </>
    )
  }
  if (id === 'cases') {
    const c = s.cases.find((x) => x.id === view)
    if (!c) return <Link to="/dao">找不到案件，返回治理</Link>
    const task = s.tasks.find((t) => t.id === c.task)
    const target = task?.slots.find((x) => x.id === c.choice)
    const editable = !c.hist && ['待补交', '复验中', '投票中'].includes(c.status) &&
      (c.chainUntil ? Date.now() < c.chainUntil : s.now < c.until)
    return (
      <>
        <h1>争议仲裁 · {c.id}</h1>
        <div className="row">
          <Badge text={c.status} />
          <Link to={'/tasks/' + c.task + '/dispute'}>缴费回放</Link>
          {!s.walletAuth && <label>
            切换仲裁身份{' '}
            <select value={s.me} onChange={(e) => act('switch', { who: e.target.value })}>
              {s.users.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>}
          {s.tasks.find((t) => t.id === c.task)?.receipt && (
            <Link to={'/tasks/' + c.task + '/receipt'}>裁决执行回执</Link>
          )}
        </div>
        <p>
          已缴 5 YD · 涉案 {money(c.amount)} USDC ·{' '}
          {['待补交', '复验中'].includes(c.status) ? '补交及复验截止' : '本轮截止'} {bj(c.chainUntil ?? c.until)} · 快照
          50 YD，5 人中任一选项满 3 票生效
        </p>
        {!c.hist && c.round >= 2 && (
          <p className="info">最终复审 · {c.reviewReason} · 到期仍未裁决将原路退还本金，已缴争议费用保留在 DAO 池。</p>
        )}
        {c.status === '升级处理' && c.round < 2 && (
          <p className="info">案件暂未形成裁决，本金冻结中。</p>
        )}
        {c.transactions?.length > 0 && (
          <details className="card">
            <summary>链上案件记录 · {c.transactions.length} 笔</summary>
            {c.transactions.map((tx: Row) => (
              <p key={tx.hash}>
                <a className="link" href={'/api/tx?hash=' + tx.hash} target="_blank" rel="noreferrer">
                  {
                    { open: '缴费开案', vote: '投票', recheck: '复验', reviewTimeout: '到期处理', settle: '本金结算' }[
                      tx.op as 'open' | 'vote' | 'recheck' | 'reviewTimeout' | 'settle'
                    ]
                  }{' '}
                  · 区块 {tx.block} · {tx.hash.slice(0, 14)}…
                </a>
              </p>
            ))}
          </details>
        )}
        <div className="pair">
          <section className="card">
            <h2>原任务要求与双方主张</h2>
            <p>
              {c.task} · {c.spec}
            </p>
            {target?.url && (
              <a className="link" href={target.url} target="_blank" rel="noreferrer">
                核对争议交付 · 预置 PNG
              </a>
            )}
            {target?.text && <blockquote>{target.text}</blockquote>}
            {c.hist && <p>历史源文件清单 · PNG、SVG（可编辑性有争议）</p>}
            {c.proofs.map((x: string, i: number) => (
              <p key={x + String(i)} className="well">
                {x}
              </p>
            ))}
            <p>被争议作者 @{userName(s, c.author)}</p>
            {editable && [c.owner, c.author, ...c.jury].includes(s.me) && (
              <textarea
                placeholder="说明理由或补充证据"
                value={q}
                onChange={(e) => input(e.target.value)}
              />
            )}
            {[c.owner, c.author].includes(s.me) && editable && (
              <button type="button" onClick={() => act('proof', { id: view, q })}>
                追加举证
              </button>
            )}
          </section>
          <section className="card">
            <h2>仲裁投票 · 第 {c.round} 轮</h2>
            {c.history?.slice(0, c.round - 1).map((v: Row, i: number) => (
              <p key={String(i + 1)}>
                第 {i + 1} 轮 · 退款 / 放款 / 补交{' '}
                {[0, 1, 2].map((k) => Object.values(v).filter((x) => x === k).length).join(' / ')}
              </p>
            ))}
            <p>{c.jury.map((x: string) => userName(s, x)).join(' / ')}</p>
            {['退款给发布者', '放款给作者', '要求补交'].slice(0, c.round === 1 ? 3 : 2).map((v, i) => (
              <div className="between" key={v}>
                <b>
                  {Object.values(c.votes).filter((x) => x === i).length} 票 ·{' '}
                  {Math.round(
                    (100 * Object.values(c.votes).filter((x) => x === i).length) / (c.jury.length || 1),
                  )}
                  %
                </b>
                <button
                  type="button"
                  disabled={
                    !editable || !c.jury.includes(s.me) || c.votes[s.me] != null || c.status !== '投票中'
                  }
                  onClick={() =>
                    show('确认裁决票', v + ' · 有效票结案后可领取 1 YD', () =>
                      act('judge', { id: view, i, q }),
                    )
                  }
                >
                  {v}
                </button>
              </div>
            ))}
            <p>
              {c.hist
                ? '历史回放，只读'
                : c.jury.includes(s.me)
                  ? '独立成员 · 每轮仅可投一次'
                  : '当事人须回避或不在快照内'}
            </p>
            {editable && c.status === '待补交' && c.author === s.me && (
              <button type="button" onClick={() => act('revise', { id: view, q })}>
                提交修订成果
              </button>
            )}
            {editable && c.status === '复验中' && c.owner === s.me && (
              <div className="row">
                <button
                  type="button"
                  onClick={() =>
                    show(
                      '确认复验通过',
                      '将结束申诉，向 @' + userName(s, c.author) + ' 支付 ' + money(c.amount) + ' MockUSDC',
                      () => act('recheck', { id: view, pass: true }),
                    )
                  }
                >
                  复验通过并放款
                </button>
                <button type="button" onClick={() => act('recheck', { id: view, pass: false })}>
                  退回原案复审
                </button>
              </div>
            )}
          </section>
        </div>
      </>
    )
  }
  if (id === 'rewards')
    return (
      <>
        <h1>YD 激励中心</h1>
        {links}
        <div className="grid">
          {[
            ['账户余额', u.yd],
            ['待领取', pending],
            ['奖励池余额', s.pool],
          ].map(([k, v]) => (
            <div className="card" key={k}>
              {k}
              <b className="big num">{v} YD</b>
            </div>
          ))}
        </div>
        <div className="card stack">
          <h2>YD 转账</h2>
          <label>
            收款账户
            <select value={payee?.id ?? ''} onChange={(e) => setRecipient(e.target.value)}>
              <option value="">{s.walletAuth ? '选择收款账号' : '选择演示账户'}</option>
              {s.users.filter((person) => person.id !== s.me).map((person) => (
                <option key={person.id} value={person.id}>{person.name}</option>
              ))}
            </select>
          </label>
          <label>
            数量（YD）
            <input type="number" min="1" max={u.yd} step="1" value={ydAmount}
              onChange={(e) => setYdAmount(e.target.value)} />
          </label>
          <button type="button" disabled={s.disconnected || !payee || !Number.isSafeInteger(amount) || amount < 1 || amount > u.yd}
            onClick={() => payee && show('确认转账', '向 ' + payee.name + ' 转账 ' + amount + ' YD', () =>
              act('sendYD', { to: payee.id, amount }),
            )}>
            转账
          </button>
        </div>
        <div className="card">
          <h2>激励资格与领取记录</h2>
          <label>
            <input type="checkbox" checked={simulate} onChange={() => sim(!simulate)} /> 演练领取失败
          </label>
          {s.rewards.map((r) => (
            <div key={r.key} className="between line">
              <b>
                {r.key} · {r.amount} YD
              </b>
              <Badge text={r.status} />
              {r.status === '待领取' && (
                <button
                  type="button"
                  onClick={() =>
                    show('确认领取', r.key + ' · ' + r.amount + ' YD', () =>
                      act('claim', { key: r.key, simulate }),
                    )
                  }
                >
                  领取
                </button>
              )}
            </div>
          ))}
          <small>任务验收 +10，独立智能体首次上架 +20，仲裁有效票 +1。YD 不可兑付。</small>
        </div>
      </>
    )
  const hidden = hide || s.disconnected,
    fmt = (v: number) => (hidden ? '••••' : money(v))
  return (
    <>
      <div className="between">
        <h1>{id ? '多资产与角色' : '钱包中心'}</h1>
        <div className="row">
          <button type="button" onClick={() => toggle(!hide)}>
            {hide ? '显示' : '隐藏'}金额
          </button>
          {!s.walletAuth && <button type="button" className="primary" onClick={() => act('connect')}>
            {s.disconnected ? '连接' : '断开'}演示钱包
          </button>}
        </div>
      </div>
      {links}
      {!id && s.mode === 'EVM' && <ExternalWallet />}
      <p>
        {u.name} · {s.walletAuth ? '登录钱包' : s.mode + ' · 本机测试账户'} {s.disconnected ? '未连接' : s.address} · USDC 均为 MockUSDC
      </p>
      {!s.disconnected && (
        <>
          <div className="pair">
            <section className="card blue">
              {s.walletAuth ? '模拟账本总资产' : '演示账户总资产'}（USDC）<b className="big num">{fmt(total)} USDC</b>
              <div className="between">
                {['可用余额', '正常托管', '争议冻结'].map((x, i) => (
                  <div key={x}>
                    {x}
                    <div className="num">{fmt([u.usdc, locked, frozen][i])}</div>
                  </div>
                ))}
              </div>
            </section>
            <section className="card">
              <h2>资产结构分布</h2>
              <div className="chart">
                {[u.usdc, locked, frozen].map((n, i) => (
                  <i
                    key={['available', 'locked', 'frozen'][i]}
                    style={{
                      width: (n / (total || 1)) * 100 + '%',
                      background: ['#4f46e5', '#059669', '#f59e0b'][i],
                    }}
                  />
                ))}
              </div>
              <p>
                YD 余额 {hidden ? '••' : u.yd} · 待领取 {hidden ? '••' : pending} · DAO 池{' '}
                {hidden ? '••' : s.dao}
              </p>
              <Link to="/wallet/rewards">查看激励</Link>
            </section>
          </div>
          {!hidden && (
            <div className="pair">
              <div className="card">
                <h3>收入分类 · 已计入可用余额</h3>
                {['放款', '雇佣', '策略收益'].map((k) => (
                  <div className="between" key={k}>
                    <span>{k === '放款' ? '竞稿收入' : k === '雇佣' ? '定向服务收入' : k}</span>
                    <b className="num">
                      {money(
                        s.ledger
                          .filter((r) => r.to === s.me && r.kind === k)
                          .reduce((n, r) => n + r.n, 0),
                      )}{' '}
                      USDC
                    </b>
                  </div>
                ))}
              </div>
              <div className="card">
                <h3>可用余额变化 · 最近 8 笔 USDC</h3>
                <Trend />
              </div>
            </div>
          )}
          {!hidden && ledger}
        </>
      )}
    </>
  )
}
/** 从当前 USDC 可用余额和最近八条相关分录反推余额趋势。 */
function Trend() {
  const { s, u } = useUI()
  let v = u.usdc
  const values = [v]
  for (const item of s.ledger
    .filter((r) => r.coin === 'USDC' && (r.from === s.me || r.to === s.me))
    .slice(0, 8)) {
    v += item.from === s.me ? item.n : -item.n
    values.unshift(v)
  }
  if (values.length === 1) return <p>尚无余额变化</p>
  const lo = Math.min(...values),
    hi = Math.max(...values)
  return (
    <>
      <svg viewBox="0 0 400 68" role="img">
        <title>可用余额变化 {values.map(money).join(' → ')}</title>
        <polyline
          fill="none"
          stroke="#4f46e5"
          strokeWidth="3"
          points={values
            .map(
              (n, i) =>
                5 + (i * 390) / (values.length - 1) + ',' + (62 - (55 * (n - lo)) / (hi - lo || 1)),
            )
            .join(' ')}
        />
      </svg>
      <div className="between">
        <small>期初 {money(v)}</small>
        <small>当前 {money(u.usdc)}</small>
      </div>
    </>
  )
}
