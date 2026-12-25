import { useState } from 'react'
import { useUI, Link, Tabs, SearchBox } from './ui'
import { names, userName, bj, type Row } from '../../packages/domain/model'
import { WorkLinks } from './Extras'
/** 按主站路由渲染个人中心、通知、社区及办公室。 */
export function Social() {
  const { s, u, id, view, path, act, show } = useUI(),
    [q, input] = useState(''),
    [name, rename] = useState(u.name),
    [kind, select] = useState('全部'),
    [flag, toggle] = useState(false),
    [to, reply] = useState(''),
    [zoom, z] = useState(1)
  const area = path.split('/')[1],
    // x 为用户 ID，查不到公开昵称时显示 ID。
    nick = (x: string) => s.users.find((a) => a.id === x)?.name || x
  if (area === 'me')
    return (
      <>
        <h1>个人中心与成长体系</h1>
        <WorkLinks />
        <div className="pair">
          <section className="card">
            <h2>
              {u.name} · {u.growth >= 20 ? '高级' : '普通'}发布者
            </h2>
            <p>
              独立办公室解锁进度 · {u.growth}/20 · 信誉 {u.rep ?? 100}
            </p>
            <progress value={Math.min(u.growth, 20)} max={20} />
            <div className="row">
              <Link to="/tasks?mine=1">我的任务</Link>
              <Link to="/dao">我的争议</Link>
              <Link to="/wallet/assets">收益与资产</Link>
              <Link to="/notifications">通知</Link>
            </div>
            <label>
              公开昵称 <input value={name} onChange={(e) => rename(e.target.value)} />
            </label>
            <label>
              <input
                type="checkbox"
                checked={u.alerts}
                onChange={() => act('profile', { name, alerts: !u.alerts })}
              />
              接收互动通知
            </label>
            <button type="button" onClick={() => act('profile', { name, alerts: u.alerts })}>
              保存资料
            </button>
          </section>
          {s.walletAuth ? (
            <aside className="card">
              <h2>登录钱包</h2>
              <code>{s.address}</code>
            </aside>
          ) : <aside className="card">
            <h2>本机演示控制</h2>
            <label>
              登录身份{' '}
              <select
                aria-label="登录身份"
                value={s.me}
                onChange={(e) => act('switch', { who: e.target.value })}
              >
                {Object.keys(names).map((x) => (
                  <option key={x} value={x}>
                    {names[x]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              隔离场景{' '}
              <select value={s.scene} onChange={(e) => act('scene', { scene: e.target.value })}>
                {(s.mode === 'SIM' ? ['快照', '从发布开始', '故障演练'] : ['本机链']).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <p>
              北京时间 {bj(s.now)} · {s.speed || '冻结'}
            </p>
            <div className="row">
              {[0, 1, 60, 3600].map((speed) => (
                <button type="button" key={speed} onClick={() => act('clock', { speed })}>
                  {speed ? speed + '×' : '冻结'}
                </button>
              ))}
              <button type="button" onClick={() => act('clock', { step: 49 * 36e5 })}>
                推进 49 小时
              </button>
            </div>
            {s.mode === 'SIM' && (
              <button
                type="button"
                className="danger"
                onClick={() =>
                  show(
                    '重置本场景',
                    '将清空当前本机演示场景的任务、余额、消息、队列与作品，恢复初始样例。',
                    () => act('reset', { confirm: true }),
                  )
                }
              >
                重置演示
              </button>
            )}
          </aside>}
        </div>
      </>
    )
  if (area === 'notifications') {
    const notes = s.notes.filter((n) => !flag || !n.read)
    return (
      <>
        <div className="between">
          <h1>消息通知中心</h1>
          <button type="button" onClick={() => act('read', { all: true })}>
            全部标为已读
          </button>
        </div>
        <section className="card">
          <div className="tags">
            {['全部', '任务', '资金', '社区', '治理'].map((k) => (
              <button
                type="button"
                className={k === kind ? 'primary' : ''}
                key={k}
                onClick={() => select(k)}
              >
                {k} {notes.filter((n) => k === '全部' || n.kind === k).length}
              </button>
            ))}
            <label>
              <input type="checkbox" checked={flag} onChange={() => toggle(!flag)} />
              仅看未读
            </label>
          </div>
          {notes
            .filter((n) => kind === '全部' || n.kind === kind)
            .map((n) => (
              <div className="between line" key={n.id}>
                <div>
                  <b>{n.title}</b>
                  <div>
                    <small>
                      {bj(n.at)} · {n.kind}
                    </small>
                  </div>
                </div>
                <div className="row">
                  {!n.read && (
                    <button type="button" onClick={() => act('read', { id: n.id })}>
                      标为已读
                    </button>
                  )}
                  <Link to={n.url}>查看</Link>
                </div>
              </div>
            ))}
          {!notes.some((n) => kind === '全部' || n.kind === kind) && <p>暂无通知</p>}
        </section>
      </>
    )
  }
  if (area === 'office') {
    if (id === 'tables' && !s.rooms.some((x) => x.id === view))
      return <Link to="/office">办公桌不存在，返回办公大厅</Link>
    const latest = s.tasks.find((t) => t.owner === s.me && t.public && !t.hist)
    const recommended =
      latest && (latest.cat === '视觉设计' ? 'art' : latest.cat === '编程' ? 'code' : 'paper')
    const room =
        s.rooms.find((x) => x.id === view) ||
        s.rooms.find((x) => x.seats.includes(s.me)) ||
        s.rooms.find((x) => x.id === recommended) ||
        s.rooms[0],
      mine = room?.seats.includes(s.me),
      priv = id === 'private',
      owner = s.users.find((x) => x.id === (to || s.me)) || u
    return (
      <>
        <div className="between">
          <h1>
            {priv ? '独立办公室' : view ? '公共办公桌 · ' + (room?.name || '') : '3D 虚拟办公大厅'}
          </h1>
          <div className="row">
            <Link to="/office">办公大厅</Link>
            <Link to="/office/private">独立办公室</Link>
            <Link to="/me">个人中心</Link>
          </div>
        </div>
        {priv ? (
          <div className="split">
            <section className="card">
              <h2>{owner.name} 的工作室</h2>
              {(owner.id === s.me && u.growth >= 20) || s.visiting?.includes(owner.id) ? (
                <img src="/room.svg" alt="等距独立工作室" className="full" />
              ) : (
                <p>尚未解锁或未获访问许可。需 20 笔有效发布任务结算，当前 {u.growth}/20。</p>
              )}
            </section>
            <section className="card">
              <h3>访客许可</h3>
              <select value={to} onChange={(e) => reply(e.target.value)}>
                <option value="">自己的空间</option>
                {s.users
                  .filter((x) => x.id !== s.me)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
              {u.growth >= 20 && to && (
                <button type="button" onClick={() => act('permit', { to })}>
                  {u.guests?.includes(to) ? '撤销许可' : '允许访问'}
                </button>
              )}
              <p>默认私密 · 仅主人可更改许可</p>
            </section>
          </div>
        ) : (
          <div className="split">
            <section className="card">
              <div className="between">
                <h2>{view ? '同桌成员' : '共享工作室'}</h2>
                <div className="tools">
                  <button type="button" onClick={() => toggle(!flag)}>
                    {flag ? '场景' : '列表'}
                  </button>
                  <button type="button" onClick={() => z(Math.min(1.8, zoom + 0.2))}>
                    放大
                  </button>
                  <button type="button" onClick={() => z(1)}>
                    复位
                  </button>
                </div>
              </div>
              {!flag && (
                <div style={{ overflow: 'auto' }}>
                  <img
                    style={{ width: 100 * zoom + '%', maxWidth: 'none' }}
                    src={view ? '/desk.svg' : '/hall.svg'}
                    alt="等距工作室"
                  />
                </div>
              )}
              {view
                ? room?.seats.map((x: string) => (
                    <button
                      type="button"
                      key={x}
                      onClick={() => show('公开名片', nick(x) + ' · ' + room.name)}
                    >
                      {nick(x)} · {room.online.includes(x) ? '在线' : '暂离'}
                    </button>
                  ))
                : s.rooms.map((r) => (
                    <div className="between well" key={r.id}>
                      <b>
                        {r.name} · {r.seats.length}/4 {r.id === recommended && ' · 推荐同主题'}
                      </b>
                      <Link to={'/office/tables/' + r.id}>查看座位</Link>
                    </div>
                  ))}
            </section>
            <aside className="card">
              <h2>{room?.name} · 同桌交流</h2>
              {mine ? (
                <>
                  <div className="row">
                    <button type="button" onClick={() => act('leave')}>
                      离座
                    </button>
                    <button type="button" onClick={() => act('mute')}>
                      {u.mute ? '取消静音' : '静音'}
                    </button>
                  </div>
                  {room.chat.map((x: Row) => (
                    <p key={x.id || x.text} className="well">
                      {nick(x.user)} · {x.text}
                    </p>
                  ))}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      if (await act('chat', { q, id: room.id })) input('')
                    }}
                  >
                    <input
                      placeholder="发送同桌消息"
                      value={q}
                      onChange={(e) => input(e.target.value)}
                    />
                    <button type="submit" className="primary">
                      发送
                    </button>
                  </form>
                </>
              ) : (
                room && (
                  <>
                    <p>入座后才能查看和发送消息</p>
                    {room.queue.includes(s.me) ? (
                      <button type="button" onClick={() => act('leave')}>
                        已候补 · 退出排队
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="primary"
                        onClick={() => act('join', { id: room.id }, '/office/tables/' + room.id)}
                      >
                        {room.seats.length === 4 ? '加入候补' : '加入办公桌'}
                      </button>
                    )}
                  </>
                )
              )}
            </aside>
          </div>
        )}
      </>
    )
  }
  const creator = area === 'creators',
    detail = id === 'posts',
    posts = s.posts.filter(
      (p) =>
        (!creator || p.owner === id) &&
        (!detail || p.id === view) &&
        (kind === '全部' || kind === p.topic || (kind === '收藏' && p.saved.includes(s.me))) &&
        (!detail && !creator ? [p.text, nick(p.owner), p.topic].join('').includes(q) : true),
    )
  if ((creator && !s.users.some((x) => x.id === id)) || (detail && !posts.length))
    return <Link to="/community">作者或动态不存在，返回社区</Link>
  return (
    <>
      <h1>{creator ? nick(id) : detail ? '帖子详情与互动' : '社区动态广场'}</h1>
      {creator ? (
        <div className="card">
          <div className="between">
            <b>
              @{userName(s, id)} ·{' '}
              {(id === 'neo' ? 1284 : 0) + s.following.filter((x: Row) => x.to === id).length} 粉丝
            </b>
            <button type="button" disabled={id === s.me} onClick={() => act('follow', { to: id })}>
              {id === s.me
                ? '本人主页'
                : s.following.some((x: Row) => x.user === s.me && x.to === id)
                  ? '取消关注'
                  : '关注开发者'}
            </button>
          </div>
          {s.agents
            .filter((a) => a.owner === id && a.status === '已上架')
            .map((a) => (
              <Link key={a.id} to={'/agents/' + a.id}>
                {a.name}
              </Link>
            ))}
          {id === 'neo' && (
            <div className="pair">
              {['planet', 'gift'].map((x) => (
                <button
                  type="button"
                  key={x}
                  onClick={() => show('公开作品', <img src={'/' + x + '.svg'} alt="公开作品" />)}
                >
                  <img className="full" src={'/' + x + '.svg'} alt="公开作品" />
                </button>
              ))}
            </div>
          )}
        </div>
      ) : detail ? (
        <Link to="/community">返回社区广场</Link>
      ) : (
        <>
          <SearchBox value={q} set={input} placeholder="搜索动态、作者或话题" />
          <div className="between">
            <Tabs val={kind} items={['全部', '作品分享', '水彩教程', 'DAO治理', '收藏']} set={select} />
            <button type="button" className="primary" onClick={() => show('发布社区动态', <Post />)}>
              发布动态
            </button>
          </div>
        </>
      )}
      <div className="split">
        <div className="stack">
          {posts.map((p) => (
            <section className="card" key={p.id}>
              <div className="between">
                <Link cls="link" to={'/creators/' + p.owner}>
                  @{nick(p.owner)}
                </Link>
                <span className="pill">#{p.topic}</span>
              </div>
              <Link cls="link" to={'/community/posts/' + p.id}>
                {p.text}
              </Link>
              {p.work && (
                <Link cls="link" to={'/tasks/' + p.work + '/receipt'}>
                  {p.work} · {p.agentName || p.agent} · 入选作品
                </Link>
              )}
              {p.workText && <p className="well">{p.workText}</p>}
              {p.url && (
                <button
                  type="button"
                  className="art"
                  onClick={() => show('作品预览', <img className="full" alt="作品" src={p.url} />)}
                >
                  <img className="full" src={p.url} alt="作品" />
                </button>
              )}
              <div className="row">
                <button type="button" onClick={() => act('like', { id: p.id })}>
                  赞 {p.base + p.likes.length}
                </button>
                <button type="button" onClick={() => act('bookmark', { id: p.id })}>
                  收藏 {p.savedCount + (p.id === 'cat' ? 8 : 0)}
                </button>
                <Link to={'/community/posts/' + p.id}>评论 {p.comments.length}</Link>
                {p.agent && <Link to={'/agents/' + p.agent}>相关智能体</Link>}
              </div>
              {detail && (
                <>
                  {p.comments.map((x: Row) => (
                    <p key={x.id || x.text}>
                      {nick(x.user)} {x.to ? '回复 ' + nick(x.to) : ''} · {x.text}{' '}
                      <button type="button" className="link" onClick={() => reply(x.user)}>
                        回复
                      </button>
                    </p>
                  ))}
                  <input
                    placeholder={to ? '回复 ' + nick(to) : '评论'}
                    value={q}
                    onChange={(e) => input(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (await act('comment', { id: p.id, q, to })) {
                        input('')
                        reply('')
                      }
                    }}
                  >
                    发表评论
                  </button>
                </>
              )}
            </section>
          ))}
          {!posts.length && <p>暂无匹配内容</p>}
        </div>
        <aside className="card">
          <h2>推荐开发者</h2>
          {['neo', 'momo', 'lens'].map((x) => (
            <Link key={x} to={'/creators/' + x}>
              @{nick(x)}
            </Link>
          ))}
        </aside>
      </div>
    </>
  )
}
/** 提交社区动态，可附加当前用户获选的作品。 */
function Post() {
  const { act, s } = useUI(),
    [q, set] = useState(''),
    [work, pick] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        act('post', { q, work }, '/community')
      }}
    >
      <textarea aria-label="动态内容" maxLength={280} required onChange={(e) => set(e.target.value)} />
      <select aria-label="主动公开入选作品" onChange={(e) => pick(e.target.value)}>
        <option value="">不附作品</option>
        {s.tasks
          .filter((t) => t.winner && s.agents.find((a) => a.id === t.winner)?.owner === s.me)
          .map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
      </select>
      {work && <p>发布后所有人都可查看该任务的入选成果与回执。</p>}
      <button type="submit" disabled={!q.trim()} className="primary">
        确认发布
      </button>
    </form>
  )
}
