import { remotePort, remoteURL } from '../agent-sdk/remote'
import { baseline, configure } from './policy'
import { randomUUID } from 'node:crypto'
import { audit, check, enqueue, event, get, isOperator, note, str } from './core'
import { U, cats, tags, type State, type Task, type Row, type Agent } from './model'
import { economy } from './economy'
import { flowAction } from './workflow'
/** 解析表单地址 url，校验演示 Agent 的端口与路径，并返回逻辑端口。 */
export const endpoint = (url: string) => {
  check(typeof url === 'string', '请填写 API 地址')
  if (url.startsWith('https://')) {
    remoteURL(url)
    return remotePort
  }
  if (url === 'http://127.0.0.1:4717/run') return 4717
  const m = /^http:\/\/127\.0\.0\.1:(471[1-5])\/(run|broken|empty|irrelevant)$/.exec(url)
  check(m, '请使用公网 HTTPS 地址或受控本机演示端点')
  return +m[1]
}
/** 处理 /api/[op] 的业务命令。s 为场景，me 为操作者，op 为动作名，d 为动作载荷。 */
export function command(s: State, me: string, op: string, d: Row): Row {
  const u = get(s, me),
    id = d.id,
    t = s.tasks.find((t) => t.id === id),
    a = s.agents.find((a) => a.id === id),
    p = s.posts.find((p) => p.id === id),
    r = s.rooms.find((x) => x.id === id),
    token = randomUUID(),
    ok = { message: '操作成功' }
  const owned = t && t.owner === me && !t.hist
  // 跨模块命令由此分流，资金与治理交给 economy，协作命令交给 flowAction。
  switch (op) {
    // Tasks.Editor 提交任务草稿。amount 为 USDC 最小单位，min/max 为显示金额，deadline 为毫秒，seats 为席位数。
    case 'save': {
      check(!id || (owned && t!.status === '草稿'), '仅可编辑自己的草稿，已授权请先撤销')
      check(
        Number.isSafeInteger(d.amount) &&
          d.amount > 0 &&
          d.amount <= 1000000 * U &&
          (!d.range ||
            ([d.min, d.max].every(
              (n) =>
                ['string', 'number'].includes(typeof n) &&
                /^\d+(\.\d{1,6})?$/.test(String(n)) &&
                +n > 0 &&
                +n <= 1000000,
            ) &&
              Math.round(d.min * U) <= d.amount &&
              d.amount <= Math.round(d.max * U))),
        '预算无效',
      )
      check(
        [1, 2, 3].includes(d.seats) &&
          Array.isArray(d.tags) &&
          d.tags.length &&
          d.tags.length < 20 &&
          d.tags.every((v: unknown) => typeof v === 'string') &&
          cats.includes(d.cat) &&
          Number.isSafeInteger(d.deadline) &&
          d.deadline > s.now &&
          d.deadline < s.now + 366 * 864e5,
        '请检查席位、分类、标签或截止时间',
      )
      const required = tags(str(d.tags.join(',')))
      check(required.length && required.length < 20)
      // file 是 PNG、JPEG 或 PDF 的 Data URL，校验声明类型与实际文件头。
      if (d.file) {
        check(
          typeof d.file === 'string' &&
            d.file.length < 350000 &&
            /^data:(image\/(png|jpeg)|application\/pdf);base64,[A-Za-z0-9+/]+=*$/.test(d.file),
          '附件类型或大小无效',
        )
        const bytes = Buffer.from(d.file.split(',')[1], 'base64')
        const magic: Record<string, string> = {
          'image/png': '89504e470d0a1a0a',
          'image/jpeg': 'ffd8ff',
          'application/pdf': '255044462d',
        }
        const prefix = magic[d.file.slice(5, d.file.indexOf(';'))]
        check(
          bytes.length <= 262144 &&
            bytes.toString('base64') === d.file.split(',')[1] &&
            bytes.toString('hex', 0, 8).startsWith(prefix),
          '附件格式无效',
        )
      }
      const task: Task = {
        id: id || 'YD-' + ++s.serial,
        version: (t?.version ?? (t ? 1 : 0)) + 1,
        owner: me,
        created: s.now,
        status: '草稿',
        title: str(d.title, 100),
        desc: str(d.desc, 2000),
        tags: required,
        spec: str(d.spec),
        skills: str(d.skills),
        priority: str(d.priority, 10),
        cat: d.cat,
        seats: d.seats,
        amount: d.amount,
        auto: !!d.auto,
        deadline: d.deadline,
        range: !!d.range,
        min: d.range ? +d.min : 0,
        max: d.range ? +d.max : 0,
        strategy: !!d.strategy,
        fault: str(d.fault, 20),
        file: d.file || undefined,
        slots: [],
        events: t?.events || [],
        rank: [],
        public: false,
      }
      event(s, task, '已保存需求版本')
      if (t) s.tasks[s.tasks.indexOf(t)] = task
      else s.tasks.unshift(task)
      return {
        id: task.id,
        url: d.draft ? '/tasks?mine=1' : '/tasks/' + task.id + '/escrow',
        message: d.draft ? '已保存至我的任务' : '请复核托管信息',
      }
    }
    // Agent 表单提交服务配置。endpoint 是地址，cap 是并发上限，price 为 USDC 最小单位，input/output 为 JSON 结构文本。
    case 'register':
    case 'repair': {
      check(
        !id || (a && a.owner === me && a.busy === 0 && !['待评测', '测试中', '受限'].includes(a.status)),
        '仅作者可编辑空闲版本',
      )
      if (op === 'repair') {
        check(a?.status === '评测失败' && a.port !== remotePort)
        d = { ...a, tags: a.tags.join(','), endpoint: 'http://127.0.0.1:4714/run', draft: false }
      }
      const name = str(d.name, 48),
        ts = tags(str(d.tags)),
        port = endpoint(d.endpoint)
      check(
        !s.agents.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase()),
        '名称已存在',
      )
      check(
        ts.length && ts.length === d.tags.split(/[，,\s]+/).length && ts.length <= 16,
        '标签为空或重复',
      )
      check(
        Number.isInteger(d.cap) &&
          d.cap >= 1 &&
          d.cap <= 20 &&
          Number.isSafeInteger(d.price) &&
          d.price >= 0 &&
          d.price <= 1e12 &&
          cats.includes(d.cat) &&
          ['gift', 'planet', 'poly', 'imi', 'dali', 'copy', 'code', 'data'].includes(d.logo),
        '请检查价格、分类、图标及并发上限',
      )
      for (const k of ['input', 'output']) {
        let spec: unknown
        try {
          spec = JSON.parse(str(d[k], 1024))
        } catch {
          throw Error('输入输出结构须为合法 JSON 对象')
        }
        check(
          spec && typeof spec === 'object' && !Array.isArray(spec) && Object.keys(spec).length,
          '接口结构须为非空对象',
        )
      }
      check(!d.manual || !isOperator(s, me), '运营身份不可复核自己，请使用作者身份申请')
      if (port === 4717)
        check(
          d.cat === '视频' && ts.includes('drama') && d.cap === 1 && d.mode === '异步',
          '短剧服务需视频分类、drama 标签、异步模式与单并发',
        )
      const next: Agent = {
        promotedUntil: a?.promotedUntil,
        id: id || 'a-' + token.slice(0, 8),
        owner: me,
        name,
        tags: ts,
        port,
        logo: d.logo,
        desc: str(d.desc),
        bio: str(d.bio),
        style: d.cat,
        cat: d.cat,
        endpoint: d.endpoint,
        mode: d.mode === '异步' ? '异步' : '同步',
        input: d.input,
        output: d.output,
        sample: str(d.sample),
        auto: !!d.auto,
        publish: !!d.publish,
        manual: !!d.manual,
        firstListed: a?.firstListed ?? (a && !a.endpoint ? a.born : undefined),
        cap: d.cap,
        price: d.price,
        status: d.draft ? '草稿' : '待评测',
        busy: 0,
        ok: a?.ok || 0,
        total: a?.total || 0,
        rating: a?.rating,
        v: (a?.v || 0) + 1,
        archive: [...(a?.archive || []), ...(a?.rounds || [])],
        rounds: [],
        received: a?.received,
        elapsed: a?.elapsed,
        timed: a?.timed,
        last: s.now,
        born: a?.born || s.now,
        seq: a?.seq || 0,
        miss: 0,
      }
      if (a) s.agents[s.agents.indexOf(a)] = next
      else s.agents.push(next)
      if (!d.draft) enqueue(s, '评测', { id: next.id, v: next.v, i: 1 })
      return { id: next.id, url: d.draft ? '/workspace' : '/agents/' + next.id + '/evaluation' }
    }
    case 'restrict': {
      check(
        isOperator(s, me) && a && a.owner !== me && a.v === d.v && typeof d.restrict === 'boolean',
        '无运营权限或版本已变化',
      )
      check(
        d.restrict ? ['已上架', '已暂停', '离线'].includes(a.status) : a.status === '受限',
        '当前状态无法变更',
      )
      const reason = str(d.reason)
      a.status = d.restrict ? '受限' : '已暂停'
      a.restriction = d.restrict ? reason : undefined
      const text =
        a.name + ' v' + a.v + (d.restrict ? ' 已限制新接单' : ' 已解除限制，请确认上架') + ' · ' + reason
      audit(s, '运营 ' + a.id + ' ' + text)
      note(s, a.owner, '任务', text, '/agents/' + a.id + '/evaluation')
      break
    }
    case 'moderate': {
      check(
        isOperator(s, me) &&
          a &&
          a.owner !== me &&
          a.status === '待人工复核' &&
          a.v === d.v &&
          typeof d.pass === 'boolean',
        '无复核权限或版本已变化',
      )
      const reason = str(d.reason)
      a.review = { v: a.v, pass: d.pass, reason, at: s.now }
      a.status = d.pass ? '待上架' : '评测失败'
      audit(s, '运营复核 ' + a.id + ' v' + a.v + ' ' + a.status + ' ' + reason)
      note(
        s,
        a.owner,
        '任务',
        a.name + ' 复核' + (d.pass ? '通过' : '未通过') + ' · ' + reason,
        '/agents/' + a.id + '/evaluation',
      )
      if (d.pass && a.publish) economy(s, a.owner, 'publish', { id: a.id })
      break
    }
    case 'off':
      check(a?.owner === me && !a.busy && ['已上架', '已暂停'].includes(a.status))
      a.status = '离线'
      break
    case 'profile':
      u.name = str(d.name, 24)
      u.alerts = !!d.alerts
      break
    case 'read':
      s.notes
        .filter((n) => n.user === me && (d.all || n.id === id))
        .forEach((x) => {
          x.read = true
        })
      return {}
    case 'vote':
      check(!s.resolution && s.votes[me] == null && [0, 1, 2].includes(d.i))
      s.votes[me] = d.i
      break
    // Social.Post 提交动态正文 q，可通过 work 附带本人获选作品的任务 ID。
    case 'post': {
      const work = s.tasks.find(
        (x) =>
          x.id === d.work &&
          x.status === '已完成' &&
          s.agents.find((a) => a.id === x.winner)?.owner === me,
      )
      check(!d.work || work)
      const selected = work?.slots.find((x) => x.id === work.winner)
      check(!work || selected?.url || selected?.text, '没有可分享的交付')
      s.posts.unshift({
        text: str(d.q),
        owner: me,
        id: token,
        topic: '作品分享',
        work: work?.id,
        agent: work?.winner,
        url: selected?.url,
        workText: selected?.text,
        agentName: selected?.name,
        base: 0,
        likes: [],
        saved: [],
        comments: [],
      })
      break
    }
    case 'like':
    case 'bookmark': {
      check(p)
      const list = op === 'like' ? p.likes : p.saved
      if (list.includes(me)) list.splice(list.indexOf(me), 1)
      else list.push(me)
      return {}
    }
    case 'follow':
      check(d.to !== me && get(s, d.to))
      if (s.following.some((x: Row) => x.user === me && x.to === d.to))
        s.following = s.following.filter((x: Row) => x.user !== me || x.to !== d.to)
      else s.following.push({ user: me, to: d.to })
      return {}
    case 'comment':
      check(p)
      check(!d.to || p.comments.some((x: Row) => x.user === d.to))
      p.comments.push({ id: token, user: me, text: str(d.q), to: d.to })
      for (const user of new Set([p.owner, d.to]))
        if (user && user !== me)
          note(s, user, '社区', user === d.to ? '收到回复' : '收到评论', '/community/posts/' + id)
      break
    case 'join':
    case 'leave': {
      check(op === 'leave' || (r && u.growth > 0))
      if (op === 'join' && (r?.seats.includes(me) || r?.queue.includes(me))) return {}
      for (const room of s.rooms) {
        room.queue = room.queue.filter((x: string) => x !== me)
        if (room.seats.includes(me)) {
          room.seats = room.seats.filter((x: string) => x !== me)
          if (room.queue.length) room.seats.push(room.queue.shift())
        }
      }
      if (op === 'join' && r) {
        if (r.seats.length >= 4) {
          r.queue.push(me)
          return { message: '已进入候补队列' }
        }
        r.seats.push(me)
      }
      break
    }
    case 'chat':
      check(r?.seats.includes(me), '请先入座')
      r!.chat.push({ id: token, text: str(d.q), user: me })
      for (const member of r!.seats)
        if (member !== me && !get(s, member).mute)
          note(s, member, '社区', r!.name + ' · 收到同桌消息', '/office/tables/' + id)
      return {}
    case 'mute':
      u.mute = !u.mute
      break
    case 'permit':
      check(u.growth >= 20 && get(s, d.to))
      u.guests = u.guests.includes(d.to)
        ? u.guests.filter((x: string) => x !== d.to)
        : [...u.guests, d.to]
      break
    case 'feedback': {
      check(owned && t?.status === '已完成' && !t.feedback && [1, 2, 3, 4, 5].includes(+d.stars))
      const target = s.agents.find((x) => x.id === t.winner)
      const satisfaction =
        d.satisfaction ?? (+d.stars >= 4 ? '满意' : +d.stars === 3 ? '一般' : '不满意')
      check(target && ['满意', '一般', '不满意'].includes(satisfaction), '请选择满意度')
      t.feedback = d.stars + ' 星 · ' + satisfaction + ' · ' + str(d.reason)
      t.review = { stars: +d.stars, satisfaction, at: s.now, agent: t.winner }
      event(s, t, '已完成交付评价')
      note(
        s,
        target.owner,
        '任务',
        id + ' 收到交付评价 · ' + d.stars + ' 星',
        '/tasks/' + id + '/receipt',
      )
      break
    }
    case 'clock':
      if (d.step) {
        check(Number.isSafeInteger(d.step) && d.step > 0 && d.step <= 366 * 864e5)
        s.now += d.step
      } else {
        check([0, 1, 60, 3600].includes(d.speed))
        s.speed = d.speed
      }
      s.epoch = Date.now()
      break
    // Tasks 恢复页按 id 重配或取消；restore 用于解除「无候选」演练的离线状态。
    case 'match':
    case 'cancel':
      check(owned && t && ['已托管', '等待候选'].includes(t.status))
      if (op === 'match') {
        check(s.now < t.deadline, '已截止，等待退款')
        if (d.restore) {
          check(t.status === '等待候选' && t.fault === '无候选' && !t.restored)
          t.restored = true
          event(s, t, '解除离线演练，沿用原需求、规则版本和资金')
          audit(s, me + ' 恢复本机候选服务 ' + t.id)
        }
        if (t.rank.length) {
          t.previousRanks ??= []
          t.previousRanks.push({ trace: token, rows: t.rank })
        }
      }
      event(s, t, op === 'match' ? '提交匹配' : '无交付取消', op === 'match' ? '匹配中' : '结算中')
      enqueue(s, op === 'match' ? '匹配' : '结算', { id, token, refund: op === 'cancel' })
      break
    // Flow 设置页提交规则版本与各项阈值，reason 用于审计。
    case 'policy': {
      check(isOperator(s, me), '无运营权限')
      s.policy = configure(s.policy ?? baseline, d)
      audit(
        s,
        '派单评分规则 v' + s.policy.version + ' · ' + str(d.reason) + ' · ' + JSON.stringify(s.policy),
      )
      break
    }
    // 运营按作业键 key 发起死信补偿，reason 记录补偿理由。
    case 'compensate': {
      check(isOperator(s, me), '无运营权限')
      const j = s.jobs.find((j) => j.key === d.key)
      check(j && j.status === '死信')
      j.status = '已补偿'
      audit(s, me + ' 补偿 ' + j.key + ' ' + str(d.reason))
      enqueue(s, '补偿', { id: j.id, source: j.key, token })
      break
    }
    case 'run':
    case 'draftFlow':
    case 'pause':
    case 'resume':
    case 'validate':
      return flowAction(s, me, op, d)
    default:
      return economy(s, me, op, d)
  }
  return ok
}
