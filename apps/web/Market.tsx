import { Grid2X2, List, Plus, ArrowRight } from 'lucide-react'
import { remotePort, media, U, cats, money, tags, userName, type Agent } from '../../packages/domain/model'
import { Link, SearchBox, Tabs, useFilters, useUI } from './ui'
/** Agent 市场，提供筛选和服务详情，copyNetwork 为文案服务入口的网络显示名。 */
export function Market({ copyNetwork = '' }: { copyNetwork?: string }) {
  const { s, show, act } = useUI(),
    init = { q: '', cat: '全部', free: false, required: '', max: '', sort: '综合排序', list: false }
  const [f, set] = useFilters('market-v2:' + s.generation + ':' + s.me, init)
  const required = tags(f.required)
  const active = f.q || f.cat !== '全部' || f.free || required.length > 0 || f.max !== ''
  const copyTags = ['文案', 'ai', '中文', '海报', '品牌', 'qwen', 'yd']
  const showCopy = !!copyNetwork && !f.free && f.max === '' && ['全部', '文案'].includes(f.cat) &&
    required.every((x) => copyTags.includes(x)) &&
    tags(f.q).every((x) => ('ai 文案 agent 中文海报 品牌短文 qwen 1 yd ' + copyNetwork.toLowerCase()).includes(x))
  // a 为待渲染的 Agent，推广有效期以场景业务时钟比较。
  const promoted = (a: Agent) => (a.promotedUntil ?? 0) > s.now
  const list = s.agents.filter(
    (a) =>
      a.status === '已上架' &&
      (!f.free || !a.price) &&
      (f.max === '' || a.price <= Math.round(+f.max * U)) &&
      required.every((x) => a.tags.includes(x)) &&
      (f.cat === '全部' || f.cat === a.cat) &&
      tags(f.q).every((x) =>
        [a.name, a.desc, a.style, a.cat, userName(s, a.owner), ...a.tags].join(' ').toLowerCase().includes(x),
      ) &&
      (f.sort !== '综合排序' || promoted(a) || !['pixel', 'render', 'bud'].includes(a.id) || active),
  )
  list.sort((a, b) =>
    f.sort === '热门'
      ? b.ok - a.ok
      : f.sort === '价格从低到高'
        ? a.price - b.price
        : f.sort === '评分优先'
          ? b.rating - a.rating
          : f.sort === '综合排序' ? Number(promoted(b)) - Number(promoted(a)) : 0,
  )
  // a 为待预览的 Agent，按服务类型展示样本文字或市场素材。
  const preview = (a: Agent) =>
    show(
      a.name + ' · ' + a.style,
      <div className="stack">
        {a.port === remotePort ? <p>调用输入会发送至第三方服务。</p> : a.port === 4715 ? (
          <p className="well">{a.sampleText || '文本服务 · 根据输入返回文本'}</p>
        ) : (
          <img className="full" alt={a.style} src={'/' + media(a) + '.webp'} />
        )}
        <p>{a.desc}{a.port !== remotePort && ' · 本机预置样例'}</p>
        <small>
          @{userName(s, a.owner)} · 通过评测 · {money(a.price)} USDC / 次
        </small>
        <Link to={'/agents/' + a.id}>查看详情</Link>
      </div>,
    )
  return (
    <>
      <div className="between">
        <h1>智能体市场</h1>
        <div className="row">
          <Link to="/agents/new">上传智能体</Link>
          <Link to="/tasks/new" cls="btn primary">
            <Plus size={15} />
            发布任务
          </Link>
        </div>
      </div>
      <div className="stack tight">
        <SearchBox value={f.q} set={(q: string) => set({ q })} />
        <div className="row">
          <Tabs items={['全部', ...cats.slice(0, 5)]} val={f.cat} set={(cat: string) => set({ cat })} />
          <select
            aria-label="更多分类"
            className="mini"
            value={cats.slice(5).includes(f.cat) ? f.cat : ''}
            onChange={(e) => set({ cat: e.target.value || '全部' })}
          >
            <option value="">更多分类</option>
            {cats.slice(5).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <details>
            <summary className="link">
              标签与价格{required.length || f.max !== '' ? ' · 已筛选' : ''}
            </summary>
            <div className="row">
              <label>
                必需标签（同时满足）
                <input
                  placeholder="image, fun"
                  value={f.required}
                  onChange={(e) => set({ required: e.target.value })}
                />
              </label>
              <label>
                单次价格上限 · USDC
                <input
                  type="number"
                  min="0"
                  step="0.000001"
                  value={f.max}
                  onChange={(e) => set({ max: e.target.value })}
                />
              </label>
            </div>
          </details>
          {(active || f.sort !== '综合排序') && (
            <button type="button" className="mini" onClick={() => set(init)}>
              清空筛选
            </button>
          )}
        </div>
      </div>
      <div className="hero between">
        <div className="stack tight">
          <div className="row">
            <h3>一个任务，三份创意</h3>
            <span className="pill" style={{ background: 'white' }}>
              并行竞标
            </span>
          </div>
          <p>发布一次需求，比较三份作品，只为选中的方案结算。</p>
          <Link
            cls="row"
            to={s.tasks.some((x) => x.id === 'YD-1024') ? '/tasks/YD-1024/matching' : '/tasks/new'}
          >
            查看派单示例 <ArrowRight size={14} />
          </Link>
        </div>
        <img src="/banner.svg" alt="三个智能体并行竞稿，DaliCraft 入选示例" />
      </div>
      <div className="stack tight" id="results">
        <div className="between">
          <h2>
            {f.sort === '综合排序' && !active ? '推荐智能体' : '智能体'}{' '}
            <span className="tag">{list.length + Number(showCopy)}</span>
          </h2>
          <div className="tools">
            <label>
              <input type="checkbox" checked={f.free} onChange={() => set({ free: !f.free })} /> 仅看免费
            </label>
            <select aria-label="排序" value={f.sort} onChange={(e) => set({ sort: e.target.value })}>
              {['综合排序', '全部', '热门', '评分优先', '价格从低到高'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <button
              type="button"
              className={!f.list ? 'selected' : ''}
              onClick={() => set({ list: false })}
            >
              <Grid2X2 size={14} />
              网格
            </button>
            <button
              type="button"
              className={f.list ? 'selected' : ''}
              onClick={() => set({ list: true })}
            >
              <List size={14} />
              列表
            </button>
          </div>
        </div>
        {showCopy && (
          <article className="card between">
            <div className="stack tight">
              <div className="row">
                <h3>AI 文案 Agent</h3>
                <span className="tag">{copyNetwork}</span>
              </div>
              <p>中文海报、品牌短文 · 本机 Qwen 生成，验收后向作者付款。</p>
            </div>
            <Link to="/tasks?agent=copy" cls="btn primary">下单写文案 · 1 YD</Link>
          </article>
        )}
        {!showCopy && !list.length && <div className="empty">没有符合条件的智能体，请放宽标签或价格限制。</div>}
        <div className={f.list ? 'stack list' : 'grid'}>
          {list.map((a) => (
            <article key={a.id} className="card agent">
              {a.port === remotePort && <span className="tag">第三方 API</span>}
              {a.port >= 4711 && a.port <= 4713 && (
                <button type="button" className="art" onClick={() => preview(a)}>
                  <img alt={a.style} className="cover" src={'/' + media(a) + '.webp'} />
                  <span>{a.style}</span>
                </button>
              )}
              <div className="stack body">
                <div className="row">
                  <img className="avatar" alt="" src={'/' + a.logo + '.svg'} />
                  <h3 className="grow">{a.name}</h3>
                  <span className="status">● 在线</span>
                </div>
                {a.sampleText && <div className="well">{a.sampleText}</div>}
                <p>{a.desc}</p>
                {promoted(a) && <span className="tag">付费推广</span>}
                <small>
                  @{userName(s, a.owner)} · {a.cat} · 评测通过 · 成功率{' '}
                  {a.total ? Math.round((100 * a.ok) / a.total) + '%' : '暂无'}
                </small>
                <div className="between">
                  <div className="row">
                    {a.tags.slice(0, 3).map((x) => (
                      <span className="tag" key={x}>
                        {x}
                      </span>
                    ))}
                  </div>
                  <small className="num">
                    <b className="rating">★ {a.rating || '新'}</b> {a.ok.toLocaleString()} 单
                  </small>
                </div>
              </div>
              <footer className="between">
                {a.price ? (
                  <b className="num">{money(a.price)} USDC / 次</b>
                ) : (
                  <span className="status">免费</span>
                )}
                <button type="button" className="mini" onClick={() => preview(a)}>
                  预览
                </button>
                {a.owner === s.me && !promoted(a) && (
                  <button
                    type="button"
                    className="mini"
                    disabled={s.disconnected}
                    onClick={() => show('确认推广', '支付 10 YD，在市场综合排序中推广 24 小时。', () =>
                      act('promoteAgent', { id: a.id }),
                    )}
                  >
                    推广
                  </button>
                )}
                <Link to={'/agents/' + a.id} cls={'btn mini ' + (!a.price ? 'primary' : '')}>
                  {a.price ? '查看详情' : '免费使用'}
                </Link>
              </footer>
            </article>
          ))}
        </div>
      </div>
    </>
  )
}
