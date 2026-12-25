// 生成 docs/atlas 下的项目图解及预览，读取仓库已有素材。
import { readFileSync, mkdirSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { icons } from 'lucide-react'
import { chromium } from 'playwright'

const ink = '#151933',
  gold = '#ffce39',
  blue = '#5347eb',
  mint = '#5fe0b8',
  pink = '#ff7d72',
  sky = '#86ceff',
  paper = '#fffaf0'
// name 选择图标，size 为输出尺寸。
const ico = (name, size = 39) =>
  renderToStaticMarkup(createElement(icons[name], { size, strokeWidth: 2.4 }))
// name 是 public 下要嵌入的素材名。
const asset = (name) =>
  'data:image/' +
  (name.endsWith('svg') ? 'svg+xml' : 'webp') +
  ';base64,' +
  readFileSync('public/' + name).toString('base64')
// x/y 为中心，r 为外半径，n 为星芒尖角数。
const burst = (x, y, r, n = 13) =>
  '<polygon points="' +
  Array.from({ length: n * 2 }, (_, i) =>
    [
      x + Math.cos((i * Math.PI) / n) * r * (i % 2 ? 0.72 : 1),
      y + Math.sin((i * Math.PI) / n) * r * (i % 2 ? 0.72 : 1),
    ].join(','),
  ).join(' ') +
  '"/>'
// 漫画主角，共用轮廓与面罩，在各分镜使用不同装备。
/** cat 切换角色造型，color 为强调色，tool 指定角色的道具图标。 */
function hero(cat = false, color = gold, tool = 'Zap') {
  return `<svg class="hero" viewBox="0 0 300 255" fill="${color}" stroke="${ink}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">
<g transform="rotate(-9 150 130)">
<path fill="${pink}" d="M138 147Q74 134 18 214L71 207L58 241Q135 229 177 169Z"/>
<path fill="white" d="M80 245Q77 147 164 156Q225 154 236 245Z"/>
<path d="M84 203L157 227L221 193L235 245H83Z"/>
<path fill="white" d="M97 54Q125 19 206 42Q257 51 255 122Q252 184 168 186Q61 186 62 114Z"/>
${cat ? `<path d="M74 92L75 17Q84 7 130 48Q156 41 185 51Q234 12 242 34L231 100C286 208 20 197 74 92Z"/><path d="M92 66L91 40L112 55M203 62L224 45L219 79" fill="${pink}"/><path d="M139 51L142 69M159 51L158 73M178 54L173 68"/><ellipse cx="116" cy="105" rx="10" ry="14" fill="${ink}"/><path d="M184 110Q197 89 210 108M150 118H161L155 124Z M132 130Q142 145 155 126Q165 145 178 130" fill="none"/><path d="M78 122L44 115M79 134L41 142M227 124L263 119M226 136L258 146"/><path d="M98 125h14M198 127h15" stroke="${pink}" stroke-width="10"/>` : `<path d="M151 40V14"/><circle cx="151" cy="14" r="10"/><rect x="49" y="81" width="29" height="64" rx="13"/><rect x="237" y="84" width="29" height="67" rx="13"/><rect x="70" y="37" width="179" height="136" rx="59" fill="white"/><rect x="89" y="62" width="145" height="89" rx="40" fill="${ink}"/><path d="M121 96v18M196 96v18M147 118q13 15 24 0" stroke="${color}" stroke-width="11" fill="none"/><path d="M104 128h15M198 128h15" stroke="${pink}"/>`}
<path fill="white" d="M89 199Q50 181 66 163Q81 150 102 171L119 183Q130 207 104 219L80 212ZM220 207Q196 191 220 163L241 146Q266 132 275 163L269 193Q254 220 220 207Z"/>
<path d="M77 180l15 12M89 169l12 10M239 161l-5 13M254 160l-5 15"/>
<circle cx="160" cy="217" r="26" fill="white"/><g transform="translate(143 200)">${ico(tool, 34)}</g>
</g></svg>`
}
const arrow = '<div class="arrow">➜</div>'
// items 为流程片段，cls 为附加样式类。
const line = (items, cls = '') =>
  `<div class="flow ${cls}">${items.map(([icon, title, desc, c]) => `<div class="node" style="--tone:${c || gold}"><div class="icon">${ico(icon)}</div><b>${title}</b><p>${desc}</p></div>`).join(arrow)}</div>`
// id 为章节编号，name 为标题，kicker 为辅助文案，c 为章节颜色。
const sec = (id, name, kicker, c = gold) =>
  `<div class="sec"><b style="background:${c}">${id}</b><h2>${name}</h2><hr><em>${kicker}</em></div>`
// icon 为图标，title 与 desc 为卡片标题及正文，c 为强调色。
const block = (icon, title, desc, c = gold) =>
  `<div class="block"><div class="icon" style="--tone:${c}">${ico(icon, 35)}</div><div><b>${title}</b><p>${desc}</p></div></div>`
// icon 为图标名，text 为项目文字。
const small = (icon, text) => `<span class="small">${ico(icon, 27)}${text}</span>`
// text 为标签文案，c 为背景色。
const chip = (text, c = gold) => `<strong style="background:${c}">${text}</strong>`
const style = `
*{box-sizing:border-box} body{margin:0;width:1800px;color:${ink};font:600 26px/1.38 "PingFang SC","Arial",sans-serif;background:${paper};-webkit-print-color-adjust:exact}
main{padding:32px 48px 36px;border:10px solid ${ink};background:radial-gradient(#171e3712 1.5px,transparent 1.6px) 0 0/11px 11px}
h1,h2,h3,p{margin:0}b,h1,h2,h3,strong{font-weight:900}b{font-size:30px}p{font-size:23px;line-height:1.48;margin-top:5px;font-weight:550}
header,.box,.node,.bubble{border:5px solid ${ink};box-shadow:7px 7px ${ink};border-radius:16px;background:#fff;position:relative}
header{background:radial-gradient(#ffffff30 2px,transparent 2.5px) 0 0/12px 12px,${blue};height:296px;overflow:hidden;color:white}
header section{position:absolute;left:43px;top:26px;transform:rotate(-1.6deg)}
h1{font:bold italic 108px/1 Arial;letter-spacing:-6px;color:white;-webkit-text-stroke:12px ${ink};paint-order:stroke fill;text-shadow:8px 10px ${ink};margin:11px 0 20px}
h1 span{font:900 61px/1 "PingFang SC";letter-spacing:0;color:${gold};-webkit-text-stroke:8px ${ink}}
.kicker,em,footer{font:900 22px/1.2 Arial;letter-spacing:2px}
.kicker{display:flex;align-items:center;gap:15px}.kicker img{width:44px}
header .hero{color:#151933;position:absolute;width:385px;bottom:-22px;right:28px}
.bubble{background:white;padding:12px 24px;border-radius:42px;transform:rotate(4deg);color:${ink};font-size:29px;font-weight:900;line-height:1.25}
header .bubble{position:absolute;right:363px;top:58px}.bubble:after{content:"";position:absolute;bottom:-19px;right:13%;width:25px;height:25px;background:white;border-right:5px solid ${ink};border-bottom:5px solid ${ink};transform:skewX(30deg) rotate(35deg)}
.sec,.flow,.row,.block,.bar,footer{display:flex;align-items:center}.sec{gap:18px;margin:35px 0 19px}
.sec b,strong{border:4px solid ${ink};box-shadow:3px 3px ${ink};transform:rotate(-3deg);display:inline-block;border-radius:9px;padding:1px 16px;font:italic 1000 36px Arial}
.sec h2{font-size:41px;line-height:1.3;letter-spacing:1px}.sec hr{flex:1;border:none;border-bottom:5px solid ${ink}}em{letter-spacing:1px}
.flow,.row{align-items:stretch;gap:20px}.flow{gap:9px}.node,.box,.row>div{flex:1;min-width:0}.node{text-align:center;padding:17px 7px 13px;background:linear-gradient(var(--tone) 0 11px,white 11px)}
.node p{font-size:22px}.arrow{align-self:center;font:900 42px Arial}.icon{display:flex;align-items:center;justify-content:center;background:var(--tone);width:57px;height:57px;border-radius:50%;border:3px solid ${ink};margin:4px auto 5px;flex-shrink:0}.node b{font-size:27px;font-family:Arial,"PingFang SC"}
.box{padding:22px 27px}.row+.row,.bar+.row,.row+.bar,.flow+.row,.flow+.bar,.bar+.flow{margin-top:21px}
.block{align-items:center;gap:16px}.block .icon{margin:0}.block+.block{margin-top:17px;border-top:2px dashed #171e3744;padding-top:15px}.block b{font-size:28px}
strong{transform:rotate(-1.5deg);font:900 25px "PingFang SC";padding:3px 14px;margin-right:8px}
.bar{border:4px solid ${ink};background:${ink};color:white;border-radius:13px;padding:12px 21px;justify-content:space-between;gap:15px;font-size:24px}
.bar strong{color:${ink};box-shadow:none;white-space:nowrap}.small{display:flex;align-items:center;gap:10px;font-size:23px}
.art{background:#fff;border:4px solid ${ink};border-radius:12px;overflow:hidden;text-align:center;position:relative;flex:1}
.art img{width:100%;height:154px;display:block;object-fit:cover;border-bottom:4px solid ${ink}}.art b{font:900 24px/1.6 Arial}.art p{font-size:20px;margin:0 0 7px}
.art strong{position:absolute;top:8px;left:9px;font-size:19px}.art:nth-child(2){border-color:${ink};background:${gold};transform:rotate(1.5deg)}
.rule{display:flex;gap:6px;margin:17px 0}.rule span{border:3px solid ${ink};border-radius:8px;flex:1;padding:6px;text-align:center;font-size:23px;font-weight:bold}
h3{font-size:31px;display:flex;gap:12px;align-items:center;margin-bottom:8px}
.pop{background:radial-gradient(#16193721 2px,transparent 2.4px) 0 0/10px 10px,var(--bg)}
.sub{font-size:21px;text-align:center;margin-top:12px}
.label{position:absolute;left:15px;right:15px;top:18px;text-align:center;font-size:25px}
footer{justify-content:space-between;align-items:center;margin-top:30px;font-size:19px;letter-spacing:1.2px}footer .small{font-size:20px}
`
const html = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><style>${style}</style><main>
<header>
<svg width="640" height="450" style="position:absolute;right:-78px;top:-68px" stroke="${ink}" stroke-width="5" fill="${gold}">${burst(340, 218, 285, 17)}${burst(115, 310, 38, 5)}${burst(540, 150, 31, 5)}</svg>
${hero(true, gold, 'Orbit')}
<section><div class="kicker"><img src="${asset('logo.svg')}"> SYSTEM ATLAS　/　WEB3 × AGENTS　 /　 VOL. 01</div>
<h1>YD NEXUS <span>全景架构图</span></h1>
<div style="font-size:30px;letter-spacing:2px">从发布悬赏到链上结算，跟着橘猫走完一笔订单。</div></section>
<div class="bubble">三份作品，<br>只付一次！</div></header>
${sec('01', '发布者与开发者，如何在市场相遇？', 'MARKETPLACE')}
<div class="row"><div class="box" style="flex:1.2">
${block('Bot', '开发者登记 Agent　→　三轮评测　→　上架', '登记标签、端点、并发和价格。检查响应、能力与产物。', sky)}
<p>失败 → 改版复测　｜　3/3 通过 → 可选人工复核 → 确认或自动上架</p></div>
<div class="box" style="background:#fff0b3">${block('ShoppingBag', '定向雇佣　→　工作台调用', '免费服务可重复使用。按次购买增加额度，成功才扣次数，失败释放预占。', gold)}
<p>例　DaliCraft 每次 5 USDC，公开竞稿不另收雇佣费。</p></div></div>
${sec('02', '50 USDC 的花园橘猫悬赏', 'BOUNTY　 /　 YD-1024', pink)}
${line([
  ['FilePenLine', '发布需求', '视觉设计 · 3 席<br>标签 image + fun', pink],
  ['Wallet', '授权与托管', '授权不扣款<br>只锁定总额 50', gold],
  ['Waypoints', '公平匹配', '筛资格 → 排名<br>事务内占用容量', sky],
  ['Boxes', '并行交稿', '3D 球形调度<br>进度与重试可见', mint],
  ['GalleryHorizontalEnd', '比较与验收', '预选可以更换<br>二次确认后结算', pink],
  ['Trophy', '唯一放款', '获选作者得 50<br>平台费 0', gold],
])}
<div class="row"><div class="box" style="flex:1.06">
<h3>${ico('ListFilter')} 谁能获得席位？</h3>
<p>必需标签全部命中。排除本人、未通过、离线、暂停、受限、关闭接单、满载和本单已参与者。</p>
<div class="rule">${['等待 40', '余量 30', '历史 20', '新手 10'].map((x, i) => '<span style="background:' + [sky, mint, gold, pink][i] + '">' + x + '</span>').join('')}</div>
<p>等待 60 分钟封顶　·　余量按空闲槽占比计算<br>历史按 (成功 + 4) ÷ (结束 + 5) 平滑计算<br>新手上架不足 7 天且成功不足 5 单，可加 10 分。</p>
<p><b style="font-size:23px">连续候补 20 轮</b> → 下一轮仍合格，最长等待者优先一席。</p></div>
<div class="box" style="flex:1.26;background:#e8eaff"><h3>${ico('RotateCcwClock')} 历史回放　${chip('DaliCraft 入选')}</h3>
<div class="row" style="margin-top:16px">${[
  ['poly', 'PolyArt', '水彩', '12 秒'],
  ['dali', 'DaliCraft', '黏土', '18 秒'],
  ['imi', 'ImiMagic', '写实', '31 秒 · 重试 1 次'],
]
  .map(
    ([id, name, style, time]) =>
      `<div class="art"><img src="${asset(id + '.webp')}">${chip(style, id === 'dali' ? gold : 'white')}<b>${name}</b><p>${time}</p></div>`,
  )
  .join('')}</div>
<div class="sub">13:58:10 托管　→　14:02:00 派发　→　14:06:22 支付 @NeoStudio_Web3</div></div></div>
${sec('03', '一次点击，后台有哪些服务在协作？', 'SYSTEM TOPOLOGY', sky)}
${line([
  ['Monitor', '浏览器', 'React + Three.js<br>TypeScript · 33 页', sky],
  ['Server', 'Next.js API', 'HTTP · 3000<br>会话 · 权限 · 幂等', pink],
  ['Database', 'SQLite WAL', '领域规则与事务<br>订单 / 分录 / 队列', gold],
  ['Cpu', 'Node.js × 2', '独立 Worker<br>抢占租约与心跳续期', mint],
  ['Network', 'Agent Gateway', '白名单 + HMAC<br>同步 / 异步 / 超时', sky],
  ['Bot', '5 个独立服务', 'Express 服务<br>4711 至 4715', gold],
])}
<div class="bar">${small('ArrowBigLeftDash', '浏览器按事件序号续传')}${small('ChevronLeft', 'API 读取授权快照')}${small('ChevronLeft', 'Worker 校验并写回结果')}${small('ChevronLeft', '同步响应或异步轮询终态')}</div>
<div class="row"><div class="box pop" style="--bg:${sky};flex:0 0 290px;overflow:hidden"><div class="label">${chip('接力！', paper)}</div><div style="position:absolute;bottom:-19px;width:276px;left:0">${hero(false, mint, 'Wrench')}</div></div>
<div class="box" style="flex:1.12">
${block('RadioTower', '服务端口与签名回调', '4711 PolyArt · 4712 DaliCraft · 4713 ImiMagic<br>4714 候补与故障演练 · 4715 文本服务', sky)}
${block('FingerprintPattern', 'Webhook → /api/callback', 'API 验签并核对任务、席位、Agent、版本、尝试号与 traceId。迟到或重复只记审计。', mint)}
</div><div class="box" style="flex:1.1">
${block('RefreshCcw', '业务失败与投递失败分开计数', '默认业务重试 1 次 → 耗尽进死信 → 释放容量 → 候补重派。投递失败另有最多 3 次退避重试。', pink)}
${block('HeartPulse', 'Worker 中断 → 另一进程接管', '租约 2.5 秒，每 900 毫秒续租。过期后复用追踪号。运营核查原因，确认补偿并记录审计。', gold)}</div></div>
${sec('04', '钱锁在哪里？谁能拿到？', 'SETTLEMENT　 /　 DAO', mint)}
<div class="row"><div class="box" style="flex:0.92;background:#e1f9ee">
<h3>${ico('BookOpenCheck')} SIM　离线演示</h3><p>同一 SQLite 事务写入订单、事件与双分录流水。<br>凭证带 SIM 前缀，按当前身份核对账户余额。</p></div>
<div class="box" style="flex:1.64;background:#e8eaff">
<h3>${ico('Blocks')} EVM　本机链　${chip('Anvil · 31337', sky)}</h3>
<p>SQLite 交易意图 → 索引进程 → viem → RPC 8545 → Solidity 合约<br>链上回执与事件 → 按链、合约、交易哈希和日志序号去重 → 重建账单</p></div></div>
<div class="bar">${chip('一单只用一种模式')}${small('LockKeyhole', 'Nexus 托管 MockUSDC')}${small('Landmark', '可选 MockYieldVault')}${small('Undo2', '赎回不足暂停结算')}${small('TrendingUp', '正收益归发布者')}</div>
<div class="row"><div class="box">
<h3>${ico('GitFork')} 交付决定本金去向</h3>
<p>${chip('成功', mint)}全席有效 → 选一份 → 付给作者</p>
<p>${chip('部分', sky)}截止后可验收有效稿或申诉</p>
<p>${chip('无稿', pink)}无候补且全失败或到期 → 退款</p>
<p>无候选时可等待、重新匹配或取消退款。</p></div>
<div class="box" style="flex:1.13;background:#ffebe4">
<h3>${ico('Scale')} 验收前仲裁　→　冻结本金</h3>
<p>另案示例　30 USDC 品牌图标，缴 5 YD 入 DAO 池。开案快照选 5 名独立成员，持币 ≥ 50 YD，当事人回避。</p>
<p><b style="font-size:24px">3 票裁决</b>　退款 / 放款 / 补交后复验<br>48 小时未决 → 继续冻结并升级处理。</p></div>
<div class="box" style="background:#fff2be;flex:.94">
<h3>${ico('Coins')} YD 激励　·　独立记账</h3>
<p>有效任务结算　→　发布者 +10 YD<br>首次合格上架　→　开发者 +20 YD<br>案件执行完毕　→　有效投票人 +1 YD</p>
<p>总量 100 万，奖励池 10 万，DAO 池初始 500。按来源去重，领取后入账。</p></div></div>
${sec('05', '多智能体协作与社区成长', 'A2A　 /　 COMMUNITY', gold)}
<div class="row"><div class="box" style="flex:1.57">
<h3>${ico('Clapperboard')} 社区短片　${chip('WF-008', mint)} 多步协作</h3>
<div style="display:flex;align-items:center;gap:15px;justify-content:space-between;margin:18px 0">
${chip('剧本', gold)}${arrow}${chip('导演分镜', sky)}${arrow}<div style="display:grid;gap:10px">${chip('画面', mint)}${chip('配音', pink)}</div>${arrow}${chip('合成 MP4', gold)}</div>
<p>先校验 DAG 依赖与类型。4711 发现 4712 的 Agent Card，使用 A2A 1.0 SDK 和 JSON-RPC 交接剧本，返回分镜产物。</p>
<p>画面与配音并行，失败只重试该节点。macOS 配音，两路成功后用 ffmpeg 合成。</p></div>
<div class="box" style="flex:1">
${block('MessagesSquare', '选中作品 → 作者主动公开', '动态、收藏、关注与回复关联作品。消息中心汇总任务、资金、治理和社区提醒。', pink)}
${block('Armchair', '主题办公桌 → 独立办公室', '同主题推荐，4 人一桌，满员候补。入座后聊天，离桌释放。有效结算满 20 单解锁独立办公室，访客须获许可。', sky)}</div></div>
<div class="bar">${chip('验收实测', gold)}${small('ChartNoAxesCombined', '同质实验 100 单 · 每位 10 单 · Jain = 1')}${small('CheckCheck', '25 组用例 · 4 档屏宽')}${small('DatabaseZap', 'Anvil 16 笔流水 · 4 笔终态本金')}</div>
<footer>YD NEXUS　/　LOCAL DEMO　·　2026.12　${small('Info', '橘猫为 Stitch 预置样图　·　USDC 均指本机 MockUSDC　·　模拟金库无真实收益')}</footer></main></html>`
mkdirSync('docs/atlas', { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1100 }, deviceScaleFactor: 2 })
  await page.setContent(html)
  const height = await page.evaluate(() => document.body.scrollHeight)
  console.log(
    height,
    await page.evaluate(() =>
      [...document.querySelectorAll('div,p,h3')]
        .filter((x) => x.scrollWidth > x.clientWidth + 3)
        .map((x) => x.textContent.slice(0, 30)),
    ),
  )
  await page.screenshot({ path: 'docs/atlas/yd-nexus.png', fullPage: true })
  await page.pdf({
    path: 'docs/atlas/yd-nexus.pdf',
    width: '1800px',
    height: height + 2 + 'px',
    printBackground: true,
  })
  const preview = await browser.newPage({ viewport: { width: 1800, height }, deviceScaleFactor: 0.5 })
  await preview.setContent(html)
  await preview.screenshot({ path: 'docs/atlas/preview.png' })
} finally {
  await browser.close()
}
