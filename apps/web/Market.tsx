import { Grid2X2, List, Plus, ArrowRight } from 'lucide-react'
import { cats, money, tags, names, type Agent } from '../../packages/domain/model'
import { Link, SearchBox, Tabs, useFilters, useUI } from './ui'
export function Market() {
  const { s, show } = useUI(),
    init = { q: '', cat: '全部', free: false, sort: '综合排序', list: false }
  const [f, set] = useFilters('market', init)
  const list = s.agents.filter(
    (a, i) =>
      a.status === '已上架' &&
      (!f.free || !a.price) &&
      (f.cat === '全部' || f.cat === a.cat) &&
      tags(f.q).every((x) =>
        [a.name, a.desc, a.style, a.cat, names[a.owner], ...a.tags].join(' ').toLowerCase().includes(x),
      ) &&
      (f.sort !== '综合排序' || i < 6 || i >= 9 || f.q || f.cat !== '全部' || f.free),
  )
  list.sort((a, b) =>
    f.sort === '热门'
      ? b.ok - a.ok
      : f.sort === '价格从低到高'
        ? a.price - b.price
        : f.sort === '评分优先'
          ? b.rating - a.rating
          : 0,
  )
  const preview = (a: Agent) =>
    show(
      a.name + ' · ' + a.style,
      <div className="stack">
        <img className="full" alt={a.style} src={'/' + a.id + '.webp'} />
        <p>{a.desc} · Stitch 预置样例</p>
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
            {f.sort === '综合排序' ? '推荐智能体' : '智能体'} <span className="tag">{list.length}</span>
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
        {!list.length && (
          <div className="empty">
            没有符合条件的智能体{' '}
            <button type="button" onClick={() => set(init)}>
              清空筛选
            </button>
          </div>
        )}
        <div className={f.list ? 'stack list' : 'grid'}>
          {list.map((a) => (
            <article key={a.id} className="card agent">
              {['poly', 'dali', 'imi'].includes(a.id) && (
                <button type="button" className="art" onClick={() => preview(a)}>
                  <img alt={a.style} className="cover" src={'/' + a.id + '.webp'} />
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
                <small>
                  @{names[a.owner]} · {a.cat} · 评测通过 · 成功率{' '}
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
