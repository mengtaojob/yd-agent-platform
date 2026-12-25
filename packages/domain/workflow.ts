import { randomUUID } from 'node:crypto'
import { check, enqueue, get, str } from './core'
import { graph, type State, type Row } from './model'
/** 校验画布节点 nodes 的无环性、依赖类型和唯一终点，deps 使用节点下标。 */
export function validateGraph(nodes: Row[]) {
  check(Array.isArray(nodes) && nodes.length > 1 && nodes.length <= 15, '节点数量不合法')
  const done = new Set<number>(),
    visiting = new Set<number>()
  // i 为当前节点下标；递归访问其依赖并检测回路。
  function visit(i: number) {
    check(Number.isInteger(i) && nodes[i] && !visiting.has(i), '存在环路或悬空依赖')
    if (done.has(i)) return
    visiting.add(i)
    const n = nodes[i]
    check(
      Array.isArray(n.deps) &&
        graph()
          .concat(graph(true))
          .some((x) => x.name === n.name),
      '节点类型不受支持',
    )
    n.deps.forEach(visit)
    done.add(i)
    visiting.delete(i)
  }
  nodes.forEach((_, i) => {
    visit(i)
  })
  for (const n of nodes) {
    const inputs = n.deps.map((i: number) => nodes[i].name)
    const type: Row = {
      剧本: [],
      分镜: ['剧本'],
      画面: ['分镜'],
      配音: ['分镜'],
      合成: ['画面', '配音'],
      需求分析: [],
      文案: ['需求分析'],
      审核: ['文案'],
    }
    if (n.name === '整理')
      check(
        inputs.length && inputs.every((x: string) => !['配音', '画面', '合成'].includes(x)),
        '整理需要文本输入',
      )
    else
      check(
        type[n.name].length === inputs.length && type[n.name].every((x: string) => inputs.includes(x)),
        n.name + ' 的依赖类型不匹配',
      )
  }
  check(
    nodes.filter((n) => !nodes.some((other) => other.deps.includes(nodes.indexOf(n)))).length === 1,
    '请汇合悬空分支',
  )
}
/** 在场景 s 中为运行记录 r 的依赖均成功的节点入队，由 Worker 认领。 */
export function schedule(s: State, r: Row) {
  if (r.paused) return
  r.nodes.forEach((n: Row, i: number) => {
    if (n.status !== '等待' || !n.deps.every((j: number) => r.nodes[j].status === '成功')) return
    n.input = n.deps.map((j: number) => r.nodes[j].output).join(' | ') || r.title
    n.status = '已排队'
    n.try++
    enqueue(s, '协作', { id: r.id, i, try: n.try })
  })
}
/** 处理 Flow 画布命令。s 为场景，me 为用户，op 为动作名，d 为编辑或运行参数。 */
export function flowAction(s: State, me: string, op: string, d: Row) {
  const u = get(s, me)
  // q 是流程标题，nodes 是画布节点，fault 控制是否模拟执行故障。
  if (['run', 'draftFlow', 'validate'].includes(op)) {
    const title = str(d.q, 100)
    check(Array.isArray(d.nodes) && d.nodes.length <= 15)
    const nodes = d.nodes.map((n: Row) => ({
      uid: randomUUID(),
      name: str(n?.name),
      deps: n.deps,
      x: +n.x,
      y: +n.y,
      try: 0,
      status: '等待',
    }))
    // 允许保存编辑中的环路，但画布只能引用现有节点。
    const names = new Set([...graph(), ...graph(true)].map((x) => x.name))
    check(
      nodes.length &&
        nodes.every(
          (n: Row) =>
            names.has(n.name) &&
            [n.x, n.y].every((p) => Number.isFinite(p) && p >= 0 && p <= 100) &&
            Array.isArray(n.deps) &&
            new Set(n.deps).size === n.deps.length &&
            n.deps.every((j: number) => Number.isInteger(j) && j >= 0 && j < nodes.length),
        ),
      '节点类型、坐标或依赖无效',
    )
    if (op === 'draftFlow') {
      u.graphTitle = title
      u.graphFault = !!d.fault
      u.graph = nodes
      return { message: '草稿已保存' }
    }
    validateGraph(nodes)
    if (op === 'validate') return { message: '无环、依赖与接口类型校验通过' }
    const r = {
      user: me,
      title,
      nodes,
      id: 'WF-' + randomUUID().slice(0, 8),
      fault: !!d.fault,
      version: s.runs.length + 1,
    }
    s.runs.unshift(r)
    schedule(s, r)
    return { url: '/workflows/runs/' + r.id, id: r.id }
  }
  // d.id 为运行记录编号；重试指定节点时 d.i 为节点下标。
  const run = s.runs.find((r) => r.id === d.id && r.user === me)
  check(run)
  if (op === 'pause') run.paused = !run.paused
  else {
    const n = run.nodes[d.i]
    check(n?.status === '失败')
    n.status = '等待'
    n.error = ''
  }
  schedule(s, run)
  return {}
}
