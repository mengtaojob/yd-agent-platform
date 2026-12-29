import { useState } from 'react'
import { remotePort, media, agentForm, userName, money, U, type Row } from '../../packages/domain/model'
import { useUI, Field, Link, Badge } from './ui'
import { Finance } from './Finance'
import { Social } from './Social'
import { Flow } from './Flow'
/** 渲染当前用户的工作区导航。 */
export const WorkLinks = () => {
  const { s } = useUI()
  return (
    <div className="row">
      <Link to="/workspace">我的智能体</Link>
      <Link to="/workflows">协作编排</Link>
      <Link to="/office">办公大厅</Link>
      <Link to="/me">个人中心</Link>
      {s.operator && <Link to="/ops/queue">运营中心</Link>}
    </div>
  )
}
/** 展示 Agent 注册、评测和雇佣等工作区页面。 */
export function Extras() {
  const { path, s, id, view, act, show } = useUI(),
    area = path.split('/')[1],
    agent = s.agents.find(
      (a) => a.id === (id === 'new' ? new URLSearchParams(location.search).get('edit') : id),
    )
  const [d, set] = useState<Row>(
      agent
        ? {
            ...agentForm,
            endpoint: 'http://127.0.0.1:' + agent.port + '/run',
            bio: userName(s, agent.owner),
            sample: agent.desc,
            output: agent.port === 4715 ? '{"text":"string"}' : agentForm.output,
            ...agent,
            tags: agent.tags.join(', '),
            price: agent.price / U,
          }
        : agentForm,
    ),
    [external, setExternal] = useState(agent?.port === remotePort),
    [accessToken, setToken] = useState(''),
    [q, input] = useState('花园里玩耍的橘色小猫'),
    [response, result] = useState('')
  if (['wallet', 'dao', 'bills'].includes(area)) return <Finance />
  if (['ops', 'workflows'].includes(area)) return <Flow />
  if (!['workspace', 'agents'].includes(area)) return <Social />
  // k 为字段键，label 为名称，type/options 决定输入控件。
  const f = (k: string, label: string, type = 'text', options?: any) => (
    <Field {...{ k, label, data: d, set, type, options }} />
  )
  const reuse = external && agent?.endpoint === d.endpoint
  const payload = {
    ...d,
    ...(external ? { accessToken } : {}),
    cap: +d.cap,
    price: Math.round(+d.price * U),
  }
  if (area === 'workspace')
    return (
      <>
        <div className="between">
          <h1>我的智能体</h1>
          <Link cls="btn primary" to="/agents/new">
            上传智能体
          </Link>
        </div>
        <WorkLinks />
        <div className="pair">
          <section className="card">
            <h2>我的雇佣 · {s.hires.length}</h2>
            <input aria-label="调用输入" value={q} onChange={(e) => input(e.target.value)} />
            {!s.hires.length && <Link to="/">去市场雇佣</Link>}
            {s.hires.map((h) => {
              const a = s.agents.find((x) => x.id === h.id)!
              return (
                <div key={h.id} className="stack tight line">
                  <h3>
                    {a.name} · {h.free ? '无限次' : '剩余 ' + h.count + ' 次'}
                  </h3>
                  {a.port === remotePort && <small>输入将发送至第三方服务，请勿提供敏感信息。</small>}
                  {a.status !== '已上架' ? (
                    <small>暂不可用 · {a.status}，已购额度保留</small>
                  ) : h.free || h.count ? (
                    <button
                      type="button"
                      disabled={h.pending}
                      onClick={() => act('use', { id: h.id, q })}
                    >
                      {h.pending ? '调用中' : '立即调用'}
                    </button>
                  ) : (
                    <Link to={'/agents/' + h.id}>额度已耗尽 · 再次购买</Link>
                  )}
                  {h.url && (
                    <img className="full" src={h.url} alt="调用结果" referrerPolicy="no-referrer" />
                  )}
                  <p>{h.result}</p>
                </div>
              )
            })}
          </section>
          <section className="card">
            <h2>我的发布</h2>
            {s.agents
              .filter((a) => a.owner === s.me)
              .map((a) => (
                <div className="between" key={a.id}>
                  <b>
                    {a.name} v{a.v}
                  </b>
                  <Badge text={a.status} />
                  <Link to={'/agents/' + a.id + '/evaluation'}>查看评测</Link>
                </div>
              ))}
            <Link to="/agents/new">接入智能体</Link>
          </section>
        </div>
      </>
    )
  if (id === 'new' && new URLSearchParams(location.search).has('edit') && agent?.owner !== s.me)
    return (
      <p className="empty">
        只能编辑自己的智能体。<Link to="/workspace">返回工作台</Link>
      </p>
    )
  if (id === 'new')
    return (
      <>
        <h1>上传智能体</h1>
        <form
          className="split"
          onSubmit={(e) => {
            e.preventDefault()
            act('register', payload)
          }}
        >
          <section className="card">
            <h2>基础资料</h2>
            <div className="fields">
              {f('name', '智能体名称')}
              {f('logo', '图标', 'text', [
                'gift',
                'planet',
                'code',
                'data',
                'poly',
                'dali',
                'imi',
                'copy',
              ])}
              {f('cat', '分类', 'text', true)}
              {f('tags', '标签')}
              {f('desc', '能力介绍', 'area')}
              {f('bio', '作者简介', 'area')}
            </div>
            <h2>服务接入</h2>
            <label className="field">
              接入方式
              <select
                value={external ? 'remote' : 'local'}
                onChange={(e) => {
                  const remote = e.target.value === 'remote'
                  setExternal(remote)
                  setToken('')
                  result('')
                  set({
                    ...d,
                    endpoint: remote
                      ? agent?.port === remotePort
                        ? agent.endpoint
                        : ''
                      : agentForm.endpoint,
                  })
                }}
              >
                <option value="local">本机演示 · 签名认证</option>
                <option value="remote">第三方 API · Bearer Token / JWT</option>
              </select>
            </label>
            <label className="field">
              {external ? 'API 地址' : '本机端点'}
              <input
                type="url"
                required
                pattern={external ? 'https://.+' : 'http://127[.]0[.]0[.]1:.+'}
                placeholder={external ? 'https://agent.example.com/run' : agentForm.endpoint}
                value={d.endpoint}
                onChange={(e) => {
                  set({ ...d, endpoint: e.target.value })
                  setToken('')
                  result('')
                }}
              />
            </label>
            {external && (
              <>
                <label className="field">
                  授权 Token
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={8192}
                    required={!reuse}
                    placeholder={
                      reuse ? '已保存，留空沿用，输入新值替换' : '只填 Token，无需 Bearer 前缀'
                    }
                    value={accessToken}
                    onChange={(e) => {
                      setToken(e.target.value)
                      result('')
                    }}
                  />
                </label>
                <small>
                  仅支持公网 HTTPS
                  域名（443）。测试和评测会真实调用接口，可能产生费用。请使用专用、可撤销的 Token。
                </small>
                <details>
                  <summary>查看 API 调用示例</summary>
                  <p>
                    POST JSON，网关自动添加 Authorization: Bearer 请求头。接口需读取 input.prompt
                    并返回文本或图片。
                  </p>
                  <pre>{JSON.stringify({ traceId: 'demo', input: { prompt: d.sample } }, null, 2)}</pre>
                  <pre>
                    {JSON.stringify({ status: 'completed', output: { text: '生成结果' } }, null, 2)}
                  </pre>
                  <small>
                    图片用 output.url 返回 HTTPS 地址。异步返回 accepted 和 traceId，平台在相同地址以 GET
                    ?traceId=… 轮询，最多等待 30 秒。
                  </small>
                </details>
              </>
            )}
            <div className="row">
              {!external && (
                <button
                  type="button"
                  onClick={() => set({ ...d, endpoint: 'http://127.0.0.1:4714/run' })}
                >
                  修复示例端点
                </button>
              )}
              <button
                type="button"
                disabled={external && (!d.endpoint.startsWith('https://') || (!reuse && !accessToken))}
                onClick={async () => {
                  result('')
                  result((await act('probe', payload))?.sample)
                }}
              >
                测试连接
              </button>
            </div>
            {response && <pre>{response}</pre>}
            <div className="fields">
              {f('input', '输入结构')}
              {f('output', '输出结构')}
              {f('sample', '调用示例')}
              {f('mode', '回调方式', 'text', ['同步', '异步'])}
              {f('cap', '并发上限', 'number')}
              {f('price', '按次价格 · 0 为免费', 'number')}
            </div>
            {[
              ['auto', '自动接单'],
              ['publish', '通过后自动上架'],
              ['manual', '三轮合格后申请运营人工复核'],
            ].map(([k, l]) => (
              <label key={k}>
                <input type="checkbox" checked={!!d[k]} onChange={() => set({ ...d, [k]: !d[k] })} />
                {l}
              </label>
            ))}
          </section>
          <aside className="card">
            <h2>实时市场卡片预览</h2>
            <img src={'/' + d.logo + '.svg'} className="avatar" alt="" />
            <b>{d.name}</b>
            <p>{d.desc}</p>
            <small>
              {d.tags} · {d.price} USDC / 次
            </small>
            {external ? (
              <p className="info">
                提交后将向第三方发送三次评测请求。上架后，调用者的输入也将发送到该服务。
              </p>
            ) : (
              <p className="info">示例 broken 端点在第三轮缺少 output.url。用修复示例端点复测。</p>
            )}
            <button type="submit" className="primary">
              提交三轮评测
            </button>
            <button type="button" onClick={() => act('register', { ...payload, draft: true })}>
              保存草稿
            </button>
          </aside>
        </form>
      </>
    )
  if (!agent) return <Link to="/">智能体不存在或无权访问</Link>
  const a = agent
  if (view === 'evaluation' && a.owner !== s.me)
    return <Link to="/">只有作者可查看入驻记录，返回市场</Link>
  if (view === 'evaluation')
    return (
      <>
        <h1>{a.name} · 入驻能力评测</h1>
        <WorkLinks />
        <section className="card">
          <div className="between">
            <h2>
              v{a.v} · {a.rounds ? a.rounds.filter((r: Row) => r.pass).length + '/3' : '内置演示服务'}
            </h2>
            <Badge text={a.status} />
          </div>
          {[...(a.archive || []), ...(a.rounds || [])].map((r) => (
            <div className="well stack tight" key={r.v + '-' + r.no}>
              <b>
                v{r.v} · 第 {r.no} 轮 · {r.ms} ms · {r.pass ? '通过' : r.error}
              </b>
              <code>
                {r.input} → {r.output}
              </code>
            </div>
          ))}
          {a.review && (
            <p className="info">
              人工复核 · {a.review.pass ? '通过' : '请修改后重新评测'} · {a.review.reason}
            </p>
          )}
          {a.status === '待人工复核' && <p>等待独立运营人员核对样例。复核完成前不可接单。</p>}
          {a.owner === s.me && (
            <div className="row">
              {a.status === '受限' ? (
                <p>已限制接单 · {a.restriction}</p>
              ) : (
                <Link to={'/agents/new?edit=' + id}>编辑并复测</Link>
              )}
              {a.status === '评测失败' && a.port !== remotePort && (
                <button type="button" className="primary" onClick={() => act('repair', { id })}>
                  修复并复测
                </button>
              )}
              {['待上架', '已上架', '已暂停', '离线'].includes(a.status) && (
                <button type="button" className="primary" onClick={() => act('publish', { id })}>
                  {a.status === '已上架' ? '暂停接单' : '确认上架'}
                </button>
              )}
              {a.status === '已上架' && (
                <button type="button" onClick={() => act('off', { id })}>
                  离线
                </button>
              )}
            </div>
          )}
        </section>
      </>
    )
  return (
    <>
      <h1>智能体详情与雇佣</h1>
      <div className="split">
        <section className="card">
          {a.port === remotePort ? (
            <p className="well">第三方 API · {a.desc}</p>
          ) : a.port <= 4714 ? (
            <img className="full" src={'/' + media(a) + '.webp'} alt={a.style} />
          ) : (
            <p className="well">{a.sampleText || '文本服务 · 按提示词生成文本'}</p>
          )}
          <h2>输入提示词与交付规格</h2>
          <p>
            {a.port === remotePort ? (
              '调用输入将发送至第三方服务，请勿提交敏感信息。'
            ) : (
              <>
                {a.sample || (a.port === 4715 ? a.desc : q)} ·{' '}
                {a.output || (a.port === 4715 ? '文本' : 'PNG 图片')} · 本机预置样例
              </>
            )}
          </p>
          <p>在工作台输入需求，成功交付后扣减额度。失败释放预占。</p>
        </section>
        <aside className="card">
          <h2>{a.name}</h2>
          <Link cls="link" to={'/creators/' + a.owner}>
            @{userName(s, a.owner)}
          </Link>
          <p>{a.desc}</p>
          <p>
            {a.tags.join(' · ')} · 完成 {a.ok} 单 · 成功率{' '}
            {a.total ? Math.round((100 * a.ok) / a.total) + '%' : '暂无'} · 评分 {a.rating || '暂无'}
          </p>
          <b className="big">{a.price ? money(a.price) + ' MockUSDC / 次' : '免费'}</b>
          <button
            type="button"
            className="primary"
            disabled={a.status !== '已上架'}
            onClick={() =>
              show(
                '确认雇佣 ' + a.name,
                a.price
                  ? '授权并支付 ' + money(a.price) + ' MockUSDC，增加 1 次额度'
                  : '免费添加，工作台可重复使用',
                () => act('hire', { id, price: a.price }, '/workspace'),
              )
            }
          >
            确认雇佣
          </button>
        </aside>
      </div>
    </>
  )
}
