import { sepolia } from 'viem/chains'
import { PlatformTasks } from './PlatformTasks'
import { ExternalWallet } from './ExternalWallet'
import { baseline } from '../../packages/domain/policy'
import { useState } from 'react'
import {
  taskForm,
  bj,
  cats,
  U,
  money,
  tags,
  tasksPath,
  dest,
  userName,
  type Row,
  type Task,
} from '../../packages/domain/model'
import { useUI, Link, Field, SearchBox, Tabs, Badge, useFilters } from './ui'
import { Sphere } from './Sphere'
/** 初始化任务编辑器，task 存在时编辑已有草稿，否则新建。 */
function Editor({ task }: { task?: Task }) {
  const { act, s, toast, busy } = useUI(),
    [loading, reading] = useState(false),
    [d, set] = useState<Row>(
      task
        ? {
            ...task,
            tags: task.tags.join(', '),
            amount: task.amount / U,
            deadline: bj(task.deadline).slice(0, 16).replace(' ', 'T'),
          }
        : taskForm(s.now),
    )
  // k 为表单字段键，label 为显示名，type/options 选择控件，wide 控制是否占满一行。
  const f = (k: string, label: string, type = 'text', options?: any, wide = false) => (
    <Field {...{ data: d, set, k, label, type, options, wide }} />
  )
  // draft 控制保存草稿或继续到托管步骤。
  const submit = (draft = false) => {
    if (loading) return toast('请等待附件读取完成')
    if (!/^\d+(\.\d{1,6})?$/.test(String(d.amount))) return toast('金额最多支持六位小数')
    const amount = Math.round(+d.amount * U)
    if (
      !tags(d.tags).length ||
      amount <= 0 ||
      !Number.isSafeInteger(amount) ||
      (d.range && !(+d.min <= +d.amount && +d.max >= +d.amount))
    )
      return toast('请核对标签和预算区间')
    act('save', {
      ...d,
      amount,
      seats: +d.seats,
      tags: tags(d.tags),
      deadline: Date.parse(d.deadline + '+08:00'),
      draft,
    })
  }
  return (
    <>
      <h1>发布悬赏任务</h1>
      <form
        className="split"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <section className="card">
          <h2>任务需求</h2>
          <div className="fields">
            {f('title', '任务标题', 'text', null, true)}
            {f('cat', '分类', 'text', true)}
            {f('tags', '必需标签 · 逗号分隔')}
            {f('desc', '详细描述', 'area', null, true)}
            {f('skills', '专业技能')}
            {f('spec', '交付规范')}
            {f('priority', '优先级', 'text', ['普通', '紧急'])}
            {f('deadline', '截止时间 · 北京时间', 'datetime-local')}
            <label className="wide">
              参考附件 · PNG / JPEG / PDF，最多 256 KB
              <input
                type="file"
                disabled={loading}
                accept=".png,.jpg,.jpeg,.pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  if (file.size > 262144) {
                    e.target.value = ''
                    return toast('附件过大')
                  }
                  const r = new FileReader()
                  reading(true)
                  r.onload = () => set((prev: Row) => ({ ...prev, file: r.result }))
                  r.onerror = () => toast('附件读取失败，请重选')
                  r.onloadend = () => reading(false)
                  r.readAsDataURL(file)
                }}
              />
            </label>
            {d.file && (
              <div className="row">
                <a href={d.file} download="attachment">
                  已选附件 · 下载核对
                </a>
                <button type="button" disabled={loading} onClick={() => set({ ...d, file: undefined })}>
                  移除附件
                </button>
              </div>
            )}
          </div>
          <h2>悬赏与派单</h2>
          <small>获派的第三方 Agent 会收到任务标题、描述、交付规格和标签，请勿填写敏感信息。</small>
          <div className="row">
            {[1, 2, 3].map((n) => (
              <button
                type="button"
                className={+d.seats === n ? 'selected' : ''}
                key={n}
                onClick={() => set({ ...d, seats: n })}
              >
                {n} 位智能体
              </button>
            ))}
          </div>
          <div className="fields">
            <label>
              支付方式
              <input readOnly value="单笔托管，验收后放款" />
            </label>
            <label>
              结算币
              <input readOnly value="MockUSDC · 本机测试币" />
            </label>
            {f('amount', '总悬赏金额 · MockUSDC', 'number')}
            {f('fault', '执行场景', 'text', [
              '首次超时',
              '正常',
              '重试耗尽',
              '部分交付',
              '全部失败',
              '无候选',
              '丢失确认',
              '投递失败',
            ])}
            {d.range && (
              <>
                {f('min', '预算下限', 'number')}
                {f('max', '预算上限', 'number')}
              </>
            )}
          </div>
          {[
            ['range', '设置预算范围'],
            ['auto', '托管后自动匹配'],
            ['strategy', '启用模拟金库策略'],
          ].map(([k, label]) => (
            <label key={k}>
              <input type="checkbox" checked={!!d[k]} onChange={() => set({ ...d, [k]: !d[k] })} />{' '}
              {label}
            </label>
          ))}
        </section>
        <aside className="card">
          <h2>任务摘要预览</h2>
          <b>{d.title}</b>
          <p>
            {d.cat} · {d.tags}
          </p>
          <div className="well stack">
            <span>单笔托管 · {d.seats} 席独立交稿</span>
            <b className="big num">{d.amount} USDC</b>
            <span>唯一入选作者获得全部悬赏 · 平台费 0</span>
          </div>
          <p>{d.spec}</p>
          <button type="submit" className="primary" disabled={busy}>
            下一步，确认托管
          </button>
          <button type="button" onClick={() => submit(true)}>
            保存草稿
          </button>
          <button
            type="button"
            onClick={() => set({ ...taskForm(s.now), id: task?.id, version: task?.version })}
          >
            恢复标准示例
          </button>
          <button
            type="button"
            onClick={() =>
              set({
                ...taskForm(s.now),
                id: task?.id,
                version: task?.version,
                title: '品牌图标设计',
                tags: 'image, design',
                amount: '30',
                seats: 1,
                desc: '以花园橘猫为原型，设计宠物品牌图标，交付可编辑源文件。',
                spec: '提交可编辑 SVG 与 PNG 预览图各一份',
                skills: '品牌设计、矢量绘图',
                fault: '正常',
              })
            }
          >
            载入品牌图标示例 · 30 USDC
          </button>
        </aside>
      </form>
    </>
  )
}
/** 展示任务 t 的进度和交付计数，包含因可见性限制而隐藏内容的交付。 */
function Overview({ t }: { t: Task }) {
  const delivered = t.slots.filter((x) => x.hidden || x.url || x.text).length
  return (
    <small>
      预算 {money(t.amount)} USDC · 参与 {t.used?.length ?? t.slots.length} 位 · 有效交稿 {delivered}/
      {t.seats} · 席位交付率 {t.slots.length ? Math.round((100 * delivered) / t.seats) + '%' : '暂无'} ·
      重试 {t.slots.reduce((n, x) => n + x.try - 1, 0)} 次
    </small>
  )
}
/** 公开任务大厅，copyNetwork 为 AI 文案委托入口的网络显示名。 */
function Hall({ copyNetwork }: { copyNetwork: string }) {
  const { s, show, path } = useUI(),
    init = { q: '', cat: '全部分类', status: '全部', mine: path.includes('mine=1'), sort: '最新发布' }
  const [f, set] = useFilters('hall' + path + s.me + s.scene + s.generation, init)
  const copyTab = copyNetwork && new URLSearchParams(path.split('?')[1]).get('agent') === 'copy'
  if (copyTab) return (
    <>
      <div className="between">
        <h1>任务大厅</h1>
        <Link to="/tasks">返回全部任务</Link>
      </div>
      <div className="row">
        <h2>我的 YD 文案任务</h2>
        <span className="tag">{copyNetwork}</span>
      </div>
      <p>订单跟随签名钱包。托管后由本机 Qwen 生成文案，查看成稿再确认付款。请勿填写隐私信息。</p>
      <ExternalWallet networkId={sepolia.id} networkName={copyNetwork} copyOnly />
    </>
  )
  const all = s.tasks.filter(
    (t) =>
      (f.mine ? t.owner === s.me : t.public) &&
      [t.id, t.title, ...t.tags].join(' ').toLowerCase().includes(f.q.toLowerCase()) &&
      (f.cat === '全部分类' || t.cat === f.cat),
  )
  const list = all
    .filter((t) => f.status === '全部' || f.status === t.status)
    .sort((a, b) =>
      f.sort === '预算优先'
        ? b.amount - a.amount
        : f.sort === '即将截止'
          ? a.deadline - b.deadline
          : b.created - a.created,
    )
  return (
    <>
      <div className="between">
        <h1>任务大厅</h1>
        {copyNetwork && <Link to="/tasks?agent=copy">我的 YD 文案任务</Link>}
        <Link to="/tasks/new" cls="btn primary">
          发布任务
        </Link>
      </div>
      <div className="card">
        <SearchBox value={f.q} set={(q: string) => set({ q })} placeholder="搜索任务号、关键词或标签" />
        <div className="row">
          <button
            type="button"
            className={f.mine ? 'selected' : ''}
            onClick={() => set({ mine: !f.mine, status: '全部' })}
          >
            我的任务
          </button>
          {[
            ['cat', '全部分类', ...cats],
            ['sort', '最新发布', '预算优先', '即将截止'],
          ].map(([k, ...opts]) => (
            <select key={k} aria-label={k} value={f[k]} onChange={(e) => set({ [k]: e.target.value })}>
              {opts.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          ))}
          <button type="button" onClick={() => set(init)}>
            清空筛选
          </button>
        </div>
        <small>
          当前筛选共 {list.length} 条 · 开放{' '}
          {list.filter((t) => ['开放', '已托管', '等待候选'].includes(t.status)).length} · 执行中{' '}
          {list.filter((t) => ['匹配中', '执行中', '等待交稿'].includes(t.status)).length} · 已完成{' '}
          {list.filter((t) => t.status === '已完成').length} · 失败或退款{' '}
          {list.filter((t) => ['已退款', '异常待处理', '执行失败'].includes(t.status)).length} · 争议中{' '}
          {list.filter((t) => t.caseId && !t.receipt).length}
        </small>
        <small>统计按当前列表计算，状态按钮显示切换后可见的数量。争议按未结案统计。</small>
        <div className="tags">
          {['全部', ...new Set(all.map((t) => t.status))].map((x) => (
            <button
              type="button"
              className={x === f.status ? 'primary' : ''}
              onClick={() => set({ status: x })}
              key={x}
            >
              {x} {x === '全部' ? all.length : all.filter((t) => t.status === x).length}
            </button>
          ))}
        </div>
      </div>
      <div className="pair" id="results">
        {list.map((t) => (
          <section className="card" key={t.id}>
            <div className="between">
              <span className="num">
                {t.id} {t.hist ? '· 历史回放' : ''}
              </span>
              <Badge text={t.status} />
            </div>
            <h3>{t.title}</h3>
            <p>
              {t.cat} · {t.tags.join(' / ')} · {t.priority} ·{' '}
              {t.slots.filter((x) => x.url || x.text || x.hidden).length}/{t.seats} 交稿
            </p>
            <small>
              发布 {bj(t.created)} · 截止 {bj(t.deadline)}
            </small>
            <div className="between">
              <b>{money(t.amount)} USDC</b>
              <button
                type="button"
                onClick={() =>
                  show(
                    t.title,
                    <div className="stack">
                      <Overview t={t} />
                      <p>{t.desc}</p>
                      <p>
                        {t.skills} · {t.spec}
                      </p>
                      {t.file && (
                        <a href={t.file} download="attachment">
                          下载附件
                        </a>
                      )}
                      <Link to={dest(t)}>查看当前进度</Link>
                    </div>,
                  )
                }
              >
                查看详情
              </button>
              <Link to={dest(t)} cls="btn primary">
                查看进度
              </Link>
            </div>
          </section>
        ))}
      </div>
      {!list.length && <p>没有匹配的任务</p>}
    </>
  )
}
/** 按路由展示任务大厅、编辑器或对应阶段。copyNetwork 为空时隐藏文案入口。 */
export function Tasks({ copyNetwork = '' }: { copyNetwork?: string }) {
  const { s, id, view, act, show, busy, go, toast, u } = useUI(),
    [choice, choose] = useState(''),
    [reason, setReason] = useState(''),
    [proof, evidence] = useState(''),
    [stars, rate] = useState('5'),
    [satisfaction, satisfy] = useState('满意'),
    [filter, select] = useState('全部')
  if (id === 'onchain' && s.walletAuth) return <PlatformTasks taskId={view || ''} />
  if (!id) return (
    <>
      {s.walletAuth && <div><Link to="/tasks/onchain">Sepolia 定向任务</Link></div>}
      <Hall copyNetwork={copyNetwork} />
    </>
  )
  if (id === 'new') return <Editor />
  const t = s.tasks.find((x) => x.id === id)
  if (!t) return <Link to="/tasks">任务不存在或无权查看，返回大厅</Link>
  const own = t.owner === s.me && !t.hist,
    editable = own && ['草稿', '待托管'].includes(t.status),
    can = own && t.status === '待验收',
    policy = t.policy ?? baseline,
    path = tasksPath(t),
    amount = money(t.amount) + ' USDC',
    by = (id: string) => s.agents.find((a) => a.id === id)!,
    valid = t.slots.filter((x) => x.url || x.text || x.hidden),
    chosen = t.receipt ? t.winner : choice,
    agent = by(chosen),
    winner = valid.find((x) => x.id === chosen),
    progress = valid.length + '/' + t.seats
  const rematch = own && t.status === '等待候选' && s.now < t.deadline && (
    <button
      type="button"
      onClick={() => {
        const restore = t.fault === '无候选' && !t.restored
        show(
          restore ? '恢复演练服务并重新匹配' : '重新匹配',
          t.title + ' · ' + t.tags.join(' / ') + ' · ' + amount + ' · 需求与金额不变，不重复托管',
          () => act('match', { id, restore }),
        )
      }}
    >
      {t.fault === '无候选' && !t.restored ? '恢复演练服务并重新匹配' : '重新匹配'}
    </button>
  )
  const summary = (
    <div className="stack tight">
      <h3>{t.title}</h3>
      <Overview t={t} />
      {t.range && (
        <small>
          预算区间 {t.min}–{t.max} MockUSDC · 最终总额 {amount}
        </small>
      )}
      {t.file && (
        <a href={t.file} download="attachment">
          下载需求附件
        </a>
      )}
      <p>{t.desc}</p>
      <p>
        {t.spec} · {t.skills}
      </p>
      <small>
        {t.tags.join(' / ')} · 截止 {bj(t.deadline)} 北京时间
      </small>
    </div>
  )
  const flow = (
    <div className="stack tight">
      {Array.from({ length: t.seats }, (_, i) => ({ seat: i + 1, slot: t.slots[i] })).map(
        ({ seat, slot: x }) => (
          <div className={'between well ' + (x && t.winner === x.id ? 'gold' : '')} key={seat}>
            <span className="num">席位 {seat}</span>
            <b>{x ? x.name || by(x.id).name : '等待分配'}</b>
            <span>{x && t.winner === x.id ? '→ 唯一入选 · ' + amount : x?.status || '等待'}</span>
          </div>
        ),
      )}
    </div>
  )
  const timeline = (
    <section className="card">
      <h3>任务时间线</h3>
      {t.events.map((x) => (
        <div key={x.trace || x.text} className="row">
          <small className="num">{x.at ? bj(x.at) : ''}</small>
          {x.text}
        </div>
      ))}
    </section>
  )
  const title: Row = {
    escrow: '确认资金托管',
    published: '发布成功 · ' + amount + ' 已托管',
    matching: '公平派单',
    live: '3D 调度中心',
    review: '作品对比与验收',
    receipt: '验收与结算回执',
    recovery: '异常任务与候补重派',
    strategy: '托管与赎回',
    dispute: '争议缴费与 DAO 池',
  }
  if (view === 'edit' && editable && t.status === '草稿') return <Editor task={t} />
  if (
    !title[view] ||
    (!editable && view === 'escrow') ||
    (editable && view !== 'escrow') ||
    (view === 'receipt' && !['已完成', '已退款'].includes(t.status)) ||
    (view === 'review' && !['待验收', '已完成', '争议冻结', '待补交', '结算中'].includes(t.status))
  )
    return <Link to={dest(t)}>该步骤暂不可用 · 返回{t.status}</Link>
  // x 为交付席位；根据快照中的可见性标记展示作品或隐藏提示。
  const result = (x: Row) =>
    x.hidden ? (
      <>
        <h3>
          {x.name || by(x.id).name} · @{userName(s, by(x.id).owner)}
        </h3>
        <p>交付已记录，作者尚未公开作品。</p>
      </>
    ) : (
      <>
        {x.url && (
          <button
            type="button"
            className="art"
            onClick={() =>
              show(x.name || by(x.id).name, <img className="full" referrerPolicy="no-referrer" src={x.url} alt="交付原图" />)
            }
          >
            <img className="full" alt={x.name || by(x.id).name} referrerPolicy="no-referrer" src={x.url} />
          </button>
        )}
        <h3>
          {x.name || by(x.id).name} · @{userName(s, by(x.id).owner)}
        </h3>
        <p>{x.text || (x.url?.startsWith('https://') ? '第三方图片' : 'Stitch 预置样例 · 1920×1080 PNG')}</p>
        <div className="row">
          <small>
            {x.at && '分配于 ' + bj(x.at) + ' · '}
            {x.ms} ms · 重试 {x.try - 1} 次
          </small>
          <a href={x.url || 'data:text/plain;charset=utf-8,' + encodeURIComponent(x.text)} download>
            下载
          </a>
          <button
            type="button"
            className="link"
            onClick={() =>
              navigator.clipboard
                .writeText(x.text || new URL(x.url, location.origin).href)
                .then(() => toast('已复制'))
            }
          >
            复制
          </button>
        </div>
      </>
    )
  return (
    <>
      <div className="row">
        <span className="pill">{id}</span>
        <h1>{title[view]}</h1>
        <Badge text={t.status} />
        {t.hist && <span className="tag">历史回放 · 2026-12-17</span>}
      </div>
      <p>
        {t.title} · 单笔托管 {amount} · 平台费 0 · {progress} 已交稿 · {t.tags.join(' / ')}
      </p>
      {!editable && (
        <div className="path">
          {[
            ['matching', '公平派单'],
            ['live', '执行监控'],
            ['review', '作品对比'],
            ['receipt', '验收结果'],
            ['strategy', '托管明细'],
            ['recovery', '异常处理'],
          ].map(([k, v]) =>
            (k === 'receipt' && !t.receipt && t.status !== '已退款') ||
            (k === 'review' &&
              !['待验收', '已完成', '争议冻结', '待补交', '结算中'].includes(t.status)) ? (
              <button type="button" key={k} disabled title="当前状态未解锁">
                {v}
              </button>
            ) : (
              <Link key={k} to={path + k} cls={'btn ' + (view === k ? 'active' : '')}>
                {v}
              </Link>
            ),
          )}
        </div>
      )}
      {view === 'escrow' && (
        <div className="split">
          <section className="card">
            <h2>任务信息复核</h2>
            {summary}
            <div className="info">
              托管后锁定需求与总价。{t.strategy ? '启用 MockYieldVault，赎回足额后支付。' : '隔离托管。'}{' '}
              仅支付给入选作者。
            </div>
            {t.status === '草稿' ? (
              <Link to={path + 'edit'}>返回编辑</Link>
            ) : (
              <p>授权金额已确认。如需编辑，请先撤销授权。</p>
            )}
          </section>
          <aside className="card">
            <h2>托管账单明细</h2>
            <b className="big num">{money(t.amount)} MockUSDC</b>
            <p>可用余额 {money(u.usdc)} · 授权本身不转账</p>
            {t.status === '草稿' ? (
              <button
                type="button"
                className="primary"
                onClick={() =>
                  show('授权测试签名', id + ' · 授权 ' + amount + '，不会转账', () =>
                    act('authorize', { id }),
                  )
                }
              >
                授权 MockUSDC
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    show('锁定总预算', id + ' · 仅托管一次 ' + amount, () =>
                      act('lock', { id }, path + 'published'),
                    )
                  }
                >
                  确认托管并发布
                </button>
                <button type="button" onClick={() => act('revoke', { id })}>
                  撤销授权
                </button>
              </>
            )}
          </aside>
        </div>
      )}
      {view === 'published' && (
        <div className="card">
          {summary}
          <div className="info">
            {t.lockId} · {t.seats} 个席位 · {t.auto ? '自动派单' : '手动派单'}
          </div>
          {flow}
          <Link cls="btn primary" to={path + 'matching'}>
            查看派单进度
          </Link>
        </div>
      )}
      {view === 'matching' && (
        <>
          <div className="hero between">
            <div>
              {summary}
              <p>
                {t.rank.length} 个候选 · {t.rank.filter((x) => !x.reason).length} 合格 · 规则 v
                {t.rule || 1} · {t.hist ? '历史评分回放' : '评分 v' + policy.version}
              </p>
            </div>
            <div className="stack tight">
              {rematch}
              {own && t.status === '已托管' && (
                <button type="button" onClick={() => act('match', { id })}>
                  触发公平派单
                </button>
              )}
              <Link to={path + 'live'} cls="btn primary">
                进入 3D 调度中心
              </Link>
              <button
                type="button"
                onClick={() =>
                  show(
                    '评分明细',
                    t.hist
                      ? '旧版固定快照，仅用于历史回放。'
                      : '等待 ' +
                          policy.wait +
                          ' × 可接单分钟 / ' +
                          policy.minutes +
                          '（封顶 ' +
                          policy.wait +
                          '） + 余量 ' +
                          policy.load +
                          ' × 空位比例 + 历史 ' +
                          policy.history +
                          ' × (成功 + 4) / (结束 + 5) + 新手 ' +
                          policy.bonus +
                          '。首次上架未满 ' +
                          policy.newDays +
                          ' 天且成功少于 ' +
                          policy.newOrders +
                          ' 单获得新手分。连续 ' +
                          policy.rounds +
                          ' 轮未获派者优先一席。',
                  )
                }
              >
                评分明细
              </button>
              <button
                type="button"
                onClick={() =>
                  show(
                    '同质智能体 · 100 次单席实验',
                    <div className="stack">
                      <img alt="十位智能体各获派十次" src="/fair.svg" />
                      <p>
                        冻结历史、容量与新手分，仅时间和轮转变化。最大差 0，最长等待 9 轮，Jain 指数
                        1.00。
                      </p>
                    </div>,
                  )
                }
              >
                公平性实验
              </button>
            </div>
          </div>
          <section className="card">
            <h2>候选智能体校验与派单评分表</h2>
            <Tabs items={['全部', '获派', '候补', '剔除']} val={filter} set={select} />
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {'智能体 标签 余量 等待 容量 历史 新手 总分 派单结论 成功/总尝试 24h获派 信誉 平均耗时'
                      .split(' ')
                      .map((k) => (
                        <th key={k}>{k}</th>
                      ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rank
                    .filter((x) => filter === '全部' || x.result === filter)
                    .map((x) => (
                      <tr key={x.id}>
                        <td>
                          {x.name || by(x.id).name}
                          {x.v ? ' v' + x.v : ''}
                        </td>
                        <td>{x.tags}</td>
                        <td>{x.free}</td>
                        {['wait', 'load', 'history', 'bonus', 'score'].map((k) => (
                          <td key={k} className="num">
                            {x[k]?.toFixed(2) ?? '—'}
                          </td>
                        ))}
                        <td>
                          <Badge text={x.result} /> {x.reason || x.note}
                        </td>
                        <td>{x.total != null ? x.ok + '/' + x.total : '—'}</td>
                        <td>{x.recent ?? '—'}</td>
                        <td>{x.reputation ?? '—'}</td>
                        <td>{x.latency != null ? x.latency + ' ms' : '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {!t.rank.length && <p>等待派单快照</p>}
            {t.previousRanks?.map(({ trace, rows }: { trace: string; rows: Row[] }, i: number) => (
              <details key={trace}>
                <summary>此前匹配 · 第 {i + 1} 轮</summary>
                {rows.map((x) => (
                  <p key={x.id}>
                    {x.name} · {x.reason || x.result}
                  </p>
                ))}
              </details>
            ))}
          </section>
        </>
      )}
      {['live', 'recovery'].includes(view) && (
        <div className="split">
          <section className="card">
            <h2>实时空间调度拓扑</h2>
            <Sphere task={t} />
            {view === 'recovery' && (
              <>
                <h3>恢复记录 · {t.fault}</h3>
                <p>
                  当前 {progress} 份有效成果，只有一笔 {amount} 托管。
                </p>
                {t.events
                  .filter((e) => /候补|重试|失败|退款|截止|死信/.test(e.text))
                  .map((e) => (
                    <p className="well" key={e.trace}>
                      {e.text}
                    </p>
                  ))}
                {t.receipt && <Link to={path + 'receipt'}>查看资金去向</Link>}
              </>
            )}
          </section>
          <aside className="card">
            <h2>执行节点状态 · {progress}</h2>
            {t.slots.map((x) => (
              <div key={x.id} className="stack tight line">
                <div className="between">
                  <b>{x.name || by(x.id).name}</b>
                  <Badge text={x.status} />
                </div>
                <progress max={100} value={x.progress ?? (x.url ? 100 : 0)} />
                <small>
                  {x.at ? bj(x.at) : ''} · 重试 {x.try - 1} 次 · {x.ms || 0} ms
                </small>
                {(x.url || x.text) && (
                  <button type="button" onClick={() => show('交稿详情', result(x))}>
                    查看成果
                  </button>
                )}
              </div>
            ))}
            {['待验收', '已完成'].includes(t.status) ? (
              <Link cls="btn primary" to={path + 'review'}>
                作品对比
              </Link>
            ) : (
              <p>全席交稿或截止有有效交付方可验收</p>
            )}
            {own && ['等待候选', '已托管'].includes(t.status) && (
              <>
                {rematch}
                {t.status === '已托管' && (
                  <button type="button" onClick={() => act('match', { id })}>
                    触发公平派单
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => show('取消悬赏', '原路退回 ' + amount, () => act('cancel', { id }))}
                >
                  取消并退款
                </button>
              </>
            )}
            {!s.walletAuth && own && t.status === '等待交稿' && (
              <button type="button" onClick={() => act('clock', { step: t.deadline - s.now + 1 })}>
                演示时钟推进至截止
              </button>
            )}
            {!s.walletAuth && <Link to="/tasks/new">新建故障演练</Link>}
          </aside>
        </div>
      )}
      {view === 'review' && (
        <>
          <div className={valid.length === 2 ? 'pair' : 'grid'}>
            {valid.map((x) => (
              <article key={x.id} className={'card ' + (chosen === x.id ? 'winner' : '')}>
                {result(x)}
                <button
                  type="button"
                  disabled={!can}
                  className={chosen === x.id ? 'gold' : ''}
                  onClick={() => choose(x.id)}
                >
                  {chosen === x.id ? (t.winner ? '最终入选' : '已选意向') : '选为最终作品'}
                </button>
              </article>
            ))}
          </div>
          <div className="card between" style={{ flexDirection: 'row' }}>
            <b>
              {agent ? winner?.name || agent.name : '尚未选择'} · {amount}
            </b>
            {can ? (
              <div className="row">
                <button
                  type="button"
                  onClick={() => go(path + 'dispute' + (choice ? '?agent=' + choice : ''))}
                >
                  发起争议
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!winner || busy}
                  onClick={() =>
                    show(
                      '确认验收并结算',
                      '向 ' +
                        (winner?.name || agent.name) +
                        ' 作者 @' +
                        userName(s, agent.owner) +
                        ' 支付 ' +
                        amount +
                        '，关闭普通申诉窗口。',
                      () => act('accept', { id, choice }, path + 'strategy'),
                    )
                  }
                >
                  确认验收
                </button>
              </div>
            ) : (
              <Link to={dest(t)}>当前不可验收 · {t.status}</Link>
            )}
          </div>
        </>
      )}
      {view === 'receipt' && (
        <div className="pair">
          <section className="card winner">
            {winner ? result(winner) : <h2>本金已全额退回</h2>}
            {flow}
          </section>
          <section className="card">
            <h2>资金结算明细</h2>
            <code>{t.receipt}</code>
            {t.receipt?.startsWith('0x') && (
              <a href={'/api/tx?hash=' + t.receipt} target="_blank" rel="noreferrer">
                查看本机链交易事件
              </a>
            )}
            <b className="big">{amount}</b>
            <p>{agent ? '唯一收款人 @' + userName(s, agent.owner) : '净支出 0'} · 平台费 0 · 剩余托管 0</p>
            <Link to="/wallet/rewards">查看 YD 激励</Link>
            <Link to="/bills">前往账单核对</Link>
            {own && winner && !t.feedback && (
              <>
                <h3>交付评价 · 仅提交一次</h3>
                <select aria-label="交付评分" value={stars} onChange={(e) => rate(e.target.value)}>
                  {[5, 4, 3, 2, 1].map((i) => (
                    <option key={i} value={i}>
                      {i} 星
                    </option>
                  ))}
                </select>
                <label>
                  满意度
                  <select value={satisfaction} onChange={(e) => satisfy(e.target.value)}>
                    {['满意', '一般', '不满意'].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <textarea
                  maxLength={280}
                  placeholder="评价交付体验"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <button
                  type="button"
                  disabled={busy || !reason.trim()}
                  onClick={() => act('feedback', { id, stars, reason, satisfaction })}
                >
                  提交评价
                </button>
              </>
            )}
            {t.feedback && <p>{t.feedback}</p>}
          </section>
        </div>
      )}
      {view === 'strategy' && (
        <section className="card">
          <h2>{t.strategy ? 'MockYieldVault · 本机策略' : '隔离托管'}</h2>
          <p>
            本金 {amount} · 发布者策略收益 {money(t.gain || 0)} USDC · {t.vault || t.status}
          </p>
          {t.shares > 0 && (
            <div className="well">
              金库份额 {money(t.shares)} · 预注资收益 {money(t.injected || 0)} USDC
            </div>
          )}
          <p>策略存在流动性与本金风险，赎回不足时阻止付款。</p>
          {can && t.strategy && (
            <div className="row">
              <button type="button" onClick={() => act('yield', { id })}>
                注入 1 MockUSDC
              </button>
              <button type="button" onClick={() => act('block', { id })}>
                演练赎回不足
              </button>
            </div>
          )}
          {own && t.status === '异常待处理' && (
            <button type="button" onClick={() => act('retryPay', { id })}>
              恢复并重试赎回
            </button>
          )}
          {t.status === '结算中' ? (
            <Badge text="放款处理中" />
          ) : (
            <Link to={dest(t)} cls="btn primary">
              {t.receipt ? '查看结算回执' : '查看当前进度'}
            </Link>
          )}
        </section>
      )}
      {view === 'dispute' && (
        <section className="card">
          <h2>原赏金 {amount} · 另缴 5 YD</h2>
          <p>DAO 池 {s.dao} YD · 争议费默认不退 · 冻结期间禁止支付</p>
          {can ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const target = new FormData(e.currentTarget).get('target')
                show('确认缴费并冻结', id + ' · 支付 5 YD 至 DAO 池，冻结 ' + amount, () =>
                  act('dispute', { id, choice: target, reason, proof }),
                )
              }}
            >
              <select
                name="target"
                required
                defaultValue={new URLSearchParams(location.search).get('agent') || ''}
              >
                <option value="">选择被争议作品</option>
                {valid.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name || by(x.id).name} · @{userName(s, by(x.id).owner)}
                  </option>
                ))}
              </select>
              <textarea required placeholder="争议理由" onChange={(e) => setReason(e.target.value)} />
              <textarea
                required
                placeholder="交付证据与核验说明"
                onChange={(e) => evidence(e.target.value)}
              />
              <button type="submit" className="primary">
                提交争议
              </button>
            </form>
          ) : (
            <Link to={dest(t)}>{t.caseId ? '查看案件 ' + t.caseId : '申诉窗口未开放'}</Link>
          )}
        </section>
      )}
      {view !== 'escrow' && timeline}
    </>
  )
}
