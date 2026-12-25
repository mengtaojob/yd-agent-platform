import { baseline, labels, type Policy } from '../../packages/domain/policy'
import { useState } from 'react'
import { bj, graph, type Row } from '../../packages/domain/model'
import { WorkLinks } from './Extras'
import { Link, useUI, Badge } from './ui'
/** 展示 Agent a 的人工评测复核内容及运营操作。 */
function Review({ a }: { a: Row }) {
  const { act, show, busy } = useUI()
  const [reason, setReason] = useState('')
  return (
    <section className="card">
      <h2>
        入驻人工复核 · {a.name} v{a.v}
      </h2>
      <p>
        {a.cat} · {a.tags.join(' / ')}
      </p>
      {a.rounds.map((r: Row) => (
        <div key={r.no} className="well">
          <b>
            第 {r.no} 轮 · {r.ms} ms
          </b>
          <p>{r.input}</p>
          <code>{r.output}</code>
          {r.preview && <img className="full" alt="评测交付样例" src={r.preview} />}
        </div>
      ))}
      <label>
        复核意见
        <input maxLength={280} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="row">
        {[true, false].map((pass) => {
          const label = pass ? '复核通过' : '退回修改'
          return (
            <button
              type="button"
              key={label}
              disabled={busy || !reason.trim()}
              onClick={() =>
                show(label, a.name + ' · ' + reason, () =>
                  act('moderate', { id: a.id, v: a.v, reason, pass }),
                )
              }
            >
              {label}
            </button>
          )
        })}
      </div>
    </section>
  )
}
/** 以 policy 版本初始化派单规则表单，并随请求提交该版本。 */
function Settings({ policy }: { policy: Policy }) {
  const { act, show, busy } = useUI()
  const [data, set] = useState(policy)
  const [reason, explain] = useState('')
  return (
    <details className="card">
      <summary>公平派单参数 · v{policy.version}</summary>
      <p>四项分值合计 100。仅影响之后托管的任务，已有任务和候补使用原有快照。</p>
      <div className="fields">
        {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
          <label key={k}>
            {labels[k]}
            <input
              type="number"
              min={0}
              value={data[k]}
              onChange={(e) => set({ ...data, [k]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      <input
        placeholder="调参原因"
        value={reason}
        maxLength={280}
        onChange={(e) => explain(e.target.value)}
      />
      <button
        type="button"
        disabled={busy || !reason.trim()}
        onClick={() =>
          show('更新评分规则', '新托管任务将使用 v' + (policy.version + 1) + ' · ' + reason, () =>
            act('policy', { ...data, reason }),
          )
        }
      >
        发布新评分规则
      </button>
    </details>
  )
}
/** 展示 Agent a 的服务状态和运营可执行动作。 */
function ServiceControl({ a }: { a: Row }) {
  const { act, show, busy } = useUI()
  const [reason, set] = useState('')
  const restrict = a.status !== '受限',
    label = restrict ? '限制接单' : '解除限制'
  return (
    <div className="line stack tight">
      <b>
        {a.name} v{a.v} · {a.status}
      </b>
      {a.restriction && <small>{a.restriction}</small>}
      <div className="row">
        <input
          aria-label={a.name + '操作原因'}
          placeholder="填写操作原因"
          value={reason}
          maxLength={280}
          onChange={(e) => set(e.target.value)}
        />
        <button
          type="button"
          disabled={busy || !reason.trim()}
          onClick={() =>
            show(
              label,
              a.name +
                ' · ' +
                reason +
                (restrict ? '。已派发的席位照常执行。' : '。作者确认后才能恢复接单。'),
              () => act('restrict', { id: a.id, v: a.v, restrict, reason }),
            )
          }
        >
          {label}
        </button>
      </div>
    </div>
  )
}
/** 从 Worker 作业和任务快照汇总运营健康指标。 */
function Health() {
  const { s } = useUI()
  const attempts = s.jobs.filter((j) => ['执行', '延迟重试'].includes(j.type) && j.ms != null)
  const matched = s.tasks.filter((t) => !t.hist && t.rank.length)
  const staffed = matched.filter((t) => t.rank.filter((x) => x.result === '获派').length === t.seats)
  return (
    <section className="card">
      <h2>服务与执行质量</h2>
      <div className="row">
        <b>在线 Worker {s.online}</b>
        {(s.services || []).map((x: Row) => (
          <Badge key={x.port} text={x.port + ' · ' + (x.online ? '在线' : '离线')} />
        ))}
      </div>
      <p>
        首次派满率{' '}
        {matched.length ? ((100 * staffed.length) / matched.length).toFixed(1) + '%' : '暂无样本'} ·{' '}
        {staffed.length} / {matched.length} 单 　平均尝试耗时{' '}
        {attempts.length
          ? Math.round(attempts.reduce((n, j) => n + j.ms, 0) / attempts.length) + ' ms'
          : '暂无样本'}{' '}
        · 失败尝试 {attempts.filter((j) => j.error).length} 次
      </p>
      <p>
        业务重试 {s.jobs.filter((j) => j.type === '延迟重试').length} 次 · 重复投递{' '}
        {s.jobs.reduce((n, j) => n + Math.max(j.delivery - 1, 0), 0)} 次 · 候补重排{' '}
        {matched.reduce((n, t) => n + (t.replacements?.length || 0), 0)} 次
      </p>
      {matched
        .filter((t) => t.replacements?.length)
        .map((t) => (
          <Link key={t.id} to={'/tasks/' + t.id + '/recovery'}>
            {t.id} · 查看恢复记录
          </Link>
        ))}
    </section>
  )
}
/** 协作画布和运行详情入口，对应 workflow.ts 的保存、校验和调度命令。 */
export function Flow() {
  const { s, u, path, id, view, act, show } = useUI(),
    [nodes, update] = useState<Row[]>(u.graph || graph()),
    [idx, focus] = useState(0),
    [fault, toggle] = useState(u.graphFault ?? true),
    [q, set] = useState(u.graphTitle || '社区宣传短片'),
    [reason, explain] = useState('')
  const node = nodes[idx],
    edit = (patch: Row) => update(nodes.map((n, i) => (i === idx ? { ...n, ...patch } : n)))
  if (path === '/ops/queue')
    return !s.operator ? (
      <Link to="/me">无运营权限 · 返回个人中心</Link>
    ) : (
      <>
        <h1>运营监控与死信补偿</h1>
        <WorkLinks />
        <Health />
        <details className="card">
          <summary>智能体接单限制</summary>
          {s.serviceControls?.map((a: Row) => (
            <ServiceControl key={a.id + a.v + a.status} a={a} />
          ))}
        </details>
        <Settings key={s.policy?.version ?? 1} policy={s.policy ?? baseline} />
        {s.pendingReviews?.map((a: Row) => (
          <Review a={a} key={a.id + '-' + a.v} />
        ))}
        <div className="grid">
          {['等待', '执行中', '成功', '死信', '待重试', '已补偿'].map((k) => (
            <div key={k} className="card">
              {k}
              <b className="big">{s.jobs.filter((j) => j.status === k).length}</b>
            </div>
          ))}
        </div>
        <div className="card">
          <h2>消息与补偿记录</h2>
          <input placeholder="补偿原因" onChange={(e) => explain(e.target.value)} />
          {[...s.jobs]
            .reverse()
            .slice(0, 80)
            .map((j) => (
              <div className="between line" key={j.key}>
                <code>{j.key}</code>
                <Badge text={j.status} />
                <span>
                  投递 {j.delivery} · {j.worker} · {j.error}
                </span>
                {j.status === '死信' && (
                  <button
                    type="button"
                    disabled={!reason.trim()}
                    onClick={() =>
                      show('确认补偿', j.key + ' · ' + reason, () =>
                        act('compensate', { key: j.key, reason }),
                      )
                    }
                  >
                    补偿
                  </button>
                )}
              </div>
            ))}
          {s.audit.slice(-20).map((x) => (
            <code key={x.trace}>{x.text}</code>
          ))}
        </div>
      </>
    )
  if (id === 'runs') {
    const r = s.runs.find((x) => x.id === view)
    if (!r) return <Link to="/workflows">无运行记录，返回编排</Link>
    return (
      <>
        <h1>工作流执行监控 · {r.id}</h1>
        <div className="row">
          <Link to="/workflows">返回编辑工作流</Link>
          <button type="button" onClick={() => act('pause', { id: view })}>
            {r.paused ? '继续' : '暂停'}
          </button>
        </div>
        <section className="card">
          <h2>
            {r.title} · 版本 {r.version}
          </h2>
          {r.nodes.map((n: Row, i: number) => (
            <div key={n.uid || n.name} className="stack tight line">
              <div className="between">
                <b>
                  {n.name} · 尝试 {n.try}
                </b>
                <Badge text={n.status} />
                {n.status === '失败' && (
                  <button type="button" onClick={() => act('resume', { id: view, i })}>
                    重试此节点
                  </button>
                )}
              </div>
              <progress max={100} value={n.status === '成功' ? 100 : n.status === '运行中' ? 50 : 0} />
              <small>
                {n.start && bj(n.start) + ' 北京时间'} · {n.ms || 0} ms
              </small>
              <code>
                {n.input} → {n.output || n.error}
              </code>
              {n.trace && <small>{n.trace}</small>}
              {n.url && (
                <a href={n.url} download={r.title + '.mp4'}>
                  下载短片
                </a>
              )}
              {n.url && (
                <video controls className="full" src={n.url}>
                  <track
                    kind="captions"
                    srcLang="zh"
                    src={'/api/video?captions=1&id=' + n.url.split('=').pop()}
                    default
                  />
                </video>
              )}
            </div>
          ))}
        </section>
      </>
    )
  }
  return (
    <>
      <h1>多 Agent 工作流编排</h1>
      <WorkLinks />
      <div className="row">
        {['社区宣传短片', '需求整理'].map((x, i) => (
          <button
            type="button"
            key={x}
            onClick={() => {
              set(x)
              focus(0)
              update(graph(!!i))
            }}
          >
            {x}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            focus(0)
            update(nodes.map((n, i) => (i ? n : { ...n, deps: [nodes.length - 1] })))
          }}
        >
          构造环路
        </button>
        <button
          type="button"
          onClick={() => {
            focus(0)
            update(graph(nodes.some((n) => ['需求分析', '文案', '审核'].includes(n.name))))
          }}
        >
          修复模板
        </button>
      </div>
      <div className="split">
        <div className="card">
          <input aria-label="工作流标题" value={q} onChange={(e) => set(e.target.value)} />
          <fieldset
            aria-label="工作流节点画布"
            className="dag"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              edit({
                x: Math.min(90, Math.max(10, ((e.clientX - r.left) * 100) / r.width)),
                y: Math.max(8, Math.min(92, ((e.clientY - r.top) * 100) / r.height)),
              })
            }}
          >
            <svg aria-hidden="true">
              <defs>
                <marker id="arrow" markerWidth="7" markerHeight="7" refX="5" refY="3" orient="auto">
                  <path fill="#4f46e5" d="M0 0L6 3L0 6Z" />
                </marker>
              </defs>
              {nodes.map((n) =>
                n.deps.map(
                  (j: number) =>
                    nodes[j] && (
                      <line
                        key={'head' + n.uid + '-' + nodes[j].uid}
                        x1={nodes[j].x + '%'}
                        y1={nodes[j].y + '%'}
                        x2={(n.x + nodes[j].x) / 2 + '%'}
                        y2={(n.y + nodes[j].y) / 2 + '%'}
                        stroke="#4f46e5"
                        strokeWidth="2"
                        markerEnd="url(#arrow)"
                      />
                    ),
                ),
              )}
              {nodes.map((n) =>
                n.deps.map(
                  (j: number) =>
                    nodes[j] && (
                      <line
                        key={'edge' + n.uid + '-' + nodes[j].uid}
                        x1={nodes[j].x + '%'}
                        y1={nodes[j].y + '%'}
                        x2={n.x + '%'}
                        y2={n.y + '%'}
                        stroke="#4f46e5"
                      />
                    ),
                ),
              )}
            </svg>
            {nodes.map((n, i) => (
              <button
                type="button"
                key={n.uid}
                className={i === idx ? 'primary' : ''}
                draggable
                onDragStart={() => focus(i)}
                onClick={() => focus(i)}
                style={{ left: n.x + '%', top: n.y + '%' }}
              >
                {n.name}
              </button>
            ))}
          </fieldset>
          <div className="row">
            <button type="button" onClick={() => act('draftFlow', { nodes, q, fault })}>
              保存草稿
            </button>
            <button type="button" onClick={() => act('validate', { nodes, q })}>
              校验
            </button>
            <button type="button" className="primary" onClick={() => act('run', { nodes, q, fault })}>
              启动工作流
            </button>
          </div>
        </div>
        <aside className="card">
          <h2>节点属性与连线</h2>
          <select value={node.name} onChange={(e) => edit({ name: e.target.value })}>
            {graph()
              .concat(graph(true))
              .map((n) => (
                <option key={n.name}>{n.name}</option>
              ))}
          </select>
          <b>依赖上游</b>
          {nodes.map(
            (n, i) =>
              idx !== i && (
                <label key={n.uid}>
                  <input
                    type="checkbox"
                    checked={node.deps.includes(i)}
                    onChange={() =>
                      edit({
                        deps: node.deps.includes(i)
                          ? node.deps.filter((j: number) => i !== j)
                          : [...node.deps, i],
                      })
                    }
                  />
                  {n.name}
                </label>
              ),
          )}
          <button
            type="button"
            onClick={() => {
              focus(nodes.length)
              update([...nodes, { uid: crypto.randomUUID(), name: '整理', deps: [idx], x: 50, y: 88 }])
            }}
          >
            新增节点
          </button>
          <button
            type="button"
            disabled={nodes.length === 1}
            onClick={() => {
              update(
                nodes
                  .filter((_, i) => i !== idx)
                  .map((n) => ({
                    ...n,
                    deps: n.deps
                      .filter((j: number) => j !== idx)
                      .map((j: number) => (j > idx ? j - 1 : j)),
                  })),
              )
              focus(0)
            }}
          >
            删除节点
          </button>
          <label>
            <input type="checkbox" checked={fault} onChange={() => toggle(!fault)} />
            演练配音失败
          </label>
        </aside>
      </div>
      {s.runs.map((r) => (
        <Link key={r.id} to={'/workflows/runs/' + r.id}>
          {r.title} · {r.id}
        </Link>
      ))}
    </>
  )
}
