// 本地 EVM 部署、链上意图执行和账本对账入口，对应 contracts/Nexus.sol。
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import {
  createPublicClient,
  http,
  encodeFunctionData,
  encodeDeployData,
  keccak256,
  toBytes,
  decodeEventLog,
  zeroHash,
} from 'viem'
import { foundry } from 'viem/chains'
import { initial } from '../packages/domain/core.ts'
import { tx, save, read, blocked, one, sql } from '../packages/storage/db.ts'
import { expireDispute } from '../packages/domain/economy.ts'
import { anvilRpcUrl } from '../packages/storage/anvil.mjs'
import assert from 'node:assert/strict'
import { compile } from './compile-contracts.mjs'

export { compile }
// 本机 Anvil 的只读客户端，发送交易时复用它的 RPC 连接。
export const client = createPublicClient({
  chain: foundry,
  transport: http(anvilRpcUrl, { retryCount: 0 }),
  pollingInterval: 80,
  cacheTime: 0,
})
// method 为 RPC 方法名，params 为参数列表。
const request = (method, params = []) => client.request({ method, params })
const file = '.local/deployment.json',
  scene = '本机链'
/** 将业务字符串 s 转换为合约可用的 bytes32 标识。 */
export const hash = (s) => keccak256(toBytes(s))
// m 是带状态修订号的链上意图，键覆盖动作、业务 ID 和修订号。
const moveKey = (m) => hash(m.op + '|' + m.id + '|' + m.rev)
// 将合约区块时间从秒转换为领域层使用的毫秒。
const blockTime = async () => Number((await client.getBlock()).timestamp) * 1000
/** deadline 和 latest 分别为截止和最新链上时间（毫秒），必要时在 Anvil 挖块确认到期。 */
async function confirmElapsed(deadline, latest) {
  if (latest < deadline && deadline <= Date.now()) {
    await request('evm_mine')
    return blockTime()
  }
  return latest
}
/** 校验目标确为 chain ID 31337 的本机 Anvil。 */
export async function guard() {
  assert.equal(await client.getChainId(), 31337, '网络不符')
  assert.match(await request('web3_clientVersion'), /anvil/i)
}
/** 用已解锁的 from 发送 data 到 to 并等成功回执，部署时 to 省略。 */
async function send(from, to, data) {
  const req = { from, to, data }
  await request('eth_estimateGas', [req])
  const h = await request('eth_sendTransaction', [{ ...req, gas: '0xb71b00' }])
  const receipt = await client.waitForTransactionReceipt({ hash: h, timeout: 12000 })
  assert.equal(receipt.status, 'success')
  return receipt
}
/** 用 from 调用 contract 的方法 name，args 为 ABI 参数列表。 */
export const write = (from, contract, name, args) =>
  send(from, contract.address, encodeFunctionData({ abi: contract.abi, functionName: name, args }))
/** 读取 contract 的方法 name，args 为按 ABI 顺序传入的参数。 */
export const query = (contract, name, ...args) =>
  client.readContract({ address: contract.address, abi: contract.abi, functionName: name, args })
/** 读取本地部署清单，包含账户映射、合约地址和 ABI。 */
export const deployment = () => JSON.parse(readFileSync(file, 'utf8'))
/** 在空的本机演示链部署合约、分配初始余额并保存应用场景。 */
async function deploy() {
  await guard()
  if (existsSync(file)) {
    const old = deployment()
    if (await client.getCode({ address: old.nexus.address })) {
      console.log('使用已有部署')
      return
    }
  }
  assert(
    !one('SELECT * FROM intents') && !one('SELECT * FROM scenes WHERE scene=?', scene),
    '原链数据仍在，请恢复原链，或明确重置本机链演示后重新部署',
  )
  const [admin, ...users] = await request('eth_accounts'),
    seed = initial(scene)
  assert(users.length >= seed.users.length)
  const compiled = compile((await import('solc')).default)
  /** 部署编译产物 type，args 为构造函数参数。 */
  async function create(type, args) {
    const { abi, evm } = compiled[type],
      receipt = await send(
        admin,
        undefined,
        encodeDeployData({ abi, bytecode: '0x' + evm.bytecode.object, args }),
      )
    return { address: receipt.contractAddress, abi }
  }
  const usd = await create('DemoToken', ['MockUSDC', 6, 1000000000000n]),
    yd = await create('DemoToken', ['YD', 0, 1000000]),
    nexus = await create('Nexus', [usd.address, yd.address, 100000000])
  const vault = { address: await query(nexus, 'vault'), abi: compiled.MockYieldVault.abi }
  await write(admin, yd, 'transfer', [nexus.address, 100500])
  await write(admin, usd, 'transfer', [nexus.address, 100000000])
  const accounts = {}
  for (const [i, u] of seed.users.entries()) {
    const addr = users[i]
    accounts[u.id] = addr
    await write(admin, usd, 'transfer', [addr, u.usdc])
    await write(admin, yd, 'transfer', [addr, u.yd])
  }
  writeFileSync(file, JSON.stringify({ admin, accounts, usd, yd, nexus, vault }))
  seed.addresses = Object.fromEntries(
    Object.entries(accounts).map(([k, v]) => [k, v.slice(0, 6) + '…' + v.slice(-4)]),
  )
  tx(() => save(seed))
  console.log(
    '已部署',
    nexus.address,
    'YD',
    seed.users.map((u) => [u.id, u.yd]),
    { 奖励: seed.pool, DAO: seed.dao, 储备: seed.reserve },
  )
}
/** 读取 Nexus 自部署以来的 Applied 事件，供回执恢复与账本回放。 */
export async function logs() {
  const { nexus } = deployment()
  return client.getContractEvents({
    address: nexus.address,
    abi: nexus.abi,
    eventName: 'Applied',
    fromBlock: 0n,
    toBlock: 'latest',
  })
}
/** 将领域意图 m 转换成具体合约调用，按业务幂等键恢复已执行交易。 */
export async function applyMove(m) {
  await guard()
  const { nexus, admin, accounts, usd, yd } = deployment(),
    id = hash(m.id),
    user = accounts[m.user],
    to = accounts[m.to]
  const key = moveKey(m),
    certKey = hash('cert' + key)
  /** k 为操作键，from 为签名地址，name 为方法名，args 为固定键和业务 ID 后的参数。 */
  async function execute(k, from, name, ...args) {
    if (await query(nexus, 'done', k)) {
      const log = (await logs()).find((l) => l.args.key === k)
      assert(log, '合约已执行，等待事件')
      return client.getTransactionReceipt({ hash: log.transactionHash })
    }
    return write(from, nexus, name, [k, id, ...args])
  }
  // token 为授权代币，n 为允许 Nexus 使用的最小单位数量。
  const approve = (token, n) => write(user, token, 'approve', [nexus.address, n])
  if (m.op === 'approve') return approve(usd, m.n)
  if (m.op === 'lock') {
    if (
      !(await query(nexus, 'done', key)) &&
      (await query(usd, 'allowance', user, nexus.address)) < BigInt(m.n)
    )
      await approve(usd, m.n)
    return execute(key, user, 'lock', m.n, m.strategy)
  }
  if (m.op === 'inject') return execute(key, admin, 'inject')
  if (m.op === 'hire') {
    if (!(await query(nexus, 'done', key))) await approve(usd, m.n)
    return execute(key, user, 'hire', to, m.n)
  }
  if (m.op === 'promoteAgent' || m.op === 'sendYD') {
    if (!(await query(nexus, 'done', key))) await approve(yd, m.n)
    return m.op === 'promoteAgent'
      ? execute(key, user, 'promoteAgent')
      : execute(key, user, 'sendYD', to, m.n)
  }
  if (m.op === 'reward')
    return execute(
      key,
      admin,
      'reward',
      user,
      m.n,
      m.dao ? hash(m.id.split(' ')[1].replace('DIS', 'YD')) : zeroHash,
    )
  if (m.op === 'vote') return execute(key, user, 'vote', m.i)
  if (m.op === 'recheck') return execute(key, user, 'recheck', m.pass)
  if (m.op === 'reviewTimeout') return execute(key, admin, 'reviewTimeout')
  if (m.op === 'open' || m.op === 'settle') {
    if (Number((await query(nexus, 'jobs', id))[2]) === 1)
      await execute(
        certKey,
        admin,
        'certify',
        m.authors.map((a) => accounts[a]),
      )
    if (m.op === 'open') {
      if (!(await query(nexus, 'done', key))) await approve(yd, 5)
      return execute(
        key,
        user,
        'open',
        to,
        m.jury.map((a) => accounts[a]),
      )
    }
    return execute(key, user, 'settle', to, m.refund)
  }
  throw Error('未知合约操作')
}
/** 同步待上链场景并回填回执。crash 为测试用中断开关，用来验证恢复能力。 */
export async function sync(crash = false) {
  const pending = one('SELECT body FROM intents WHERE scene=?', scene)
  if (!pending) return
  const s = JSON.parse(pending.body),
    { nexus } = deployment()
  for (const move of s.moves) {
    const input = { ...move, rev: s.rev }
    let receipt
    try {
      receipt = await applyMove(input)
    } catch (error) {
      const c = s.cases.find((item) => item.task === move.id)
      if (s.moves.length !== 1 || !c?.chainUntil || !['vote', 'recheck'].includes(move.op)) throw error
      const now = await confirmElapsed(c.chainUntil, await blockTime())
      if (now < c.chainUntil || await query(nexus, 'done', moveKey(input)))
        throw error
      // 链上已到期且该操作从未生效，清除这条意图，让到期流程继续。
      tx(() => {
        if (one('SELECT body FROM intents WHERE scene=?', scene)?.body !== pending.body) return
        sql('DELETE FROM intents WHERE scene=?', scene)
        if (move.command) {
          sql(
            'UPDATE commands SET result=? WHERE scope=? AND key=?',
            JSON.stringify({ chainRejected: '链上投票或复验已截止，请查看案件进度' }),
            move.command.scope,
            move.command.key,
          )
        }
      })
      return
    }
    if (crash) throw Error('模拟确认后中断')
    const hash = receipt.transactionHash
    const t = s.tasks.find((t) => t.id === move.id)
    if (move.op === 'lock') t.lockId = hash
    if (move.op === 'settle') t.receipt = hash
    const applied = receipt.logs
      .filter((log) => log.address.toLowerCase() === nexus.address.toLowerCase())
      .map((log) => decodeEventLog({ abi: nexus.abi, ...log }))
      .find((e) => e.eventName === 'Applied')
    if (move.op !== 'approve') assert(applied, '缺少资金事件')
    if (t?.caseId && ['open', 'vote', 'recheck', 'reviewTimeout', 'settle'].includes(move.op)) {
      const c = s.cases.find((c) => c.id === t.caseId)
      c.transactions ??= []
      c.transactions.push({ hash, op: move.op, block: Number(receipt.blockNumber) })
      if (move.op !== 'settle' && nexus.abi.some((item) => item.name === 'reviewTimeout')) {
        const job = await query(nexus, 'jobs', applied.args.id)
        c.chainUntil = Number(job[6]) * 1000
      }
    }
    if (['lock', 'hire', 'reward', 'promoteAgent', 'sendYD'].includes(move.op))
      assert.equal(Number(applied.args.amount), move.n)
    if (move.op === 'reviewTimeout') {
      assert.equal(Number(applied.args.amount), Number(move.refund))
      assert.equal(Number(applied.args.extra), move.round)
    }
    if (move.op === 'settle') {
      assert.equal(Number(applied.args.amount), t.amount)
      assert.equal(Number(applied.args.extra), t.gain || 0)
    }
    for (const r of s.ledger)
      if (r.tx === '待上链' && r.seq <= move.seq) {
        r.tx = hash
        r.block = Number(receipt.blockNumber)
      }
    for (const log of receipt.logs)
      sql(
        'INSERT OR IGNORE INTO chainlogs VALUES(?,?,?,?,?,?)',
        31337,
        log.address,
        hash,
        log.logIndex,
        Number(log.blockNumber),
        JSON.stringify(log, (_, v) => (typeof v === 'bigint' ? String(v) : v)),
      )
    console.log('confirmed', move.op, move.id, hash)
  }
  s.moves = []
  tx(() => {
    if (one('SELECT body FROM intents WHERE scene=?', scene)?.body !== pending.body) return
    sql('DELETE FROM intents WHERE scene=?', scene)
    save(s)
  })
}
/** 基于已确认的链上时间推进到期案件并生成超时意图。 */
export async function advanceDisputes() {
  if (blocked(scene) || !deployment().nexus.abi.some((item) => item.name === 'reviewTimeout')) return
  // c 为案件记录，筛出有链上期限且仍在仲裁流程中的案件。
  const active = (c) => c.chainUntil && ['投票中', '待补交', '复验中', '升级处理'].includes(c.status)
  const next = tx(() => Math.min(...read(scene).cases.filter(active).map((c) => c.chainUntil)))
  if (!Number.isFinite(next)) return
  const now = await confirmElapsed(next, await blockTime())
  tx(() => {
    if (blocked(scene)) return
    const s = read(scene)
    const c = s.cases.find((c) => active(c) && c.chainUntil <= now)
    if (c && expireDispute(s, c)) save(s)
  })
}
/** 对比数据库与链上的账户、托管、金库、奖励和 DAO 余额。 */
export async function reconcile() {
  await guard()
  const row = one('SELECT body FROM scenes WHERE scene=?', scene)
  assert(
    existsSync(file) && row,
    '缺少本机链部署或业务数据，请核对原部署和数据库。首次使用请先 npm run deploy',
  )
  const { admin, accounts, nexus, yd, usd, vault } = deployment(),
    s = JSON.parse(row.body)
  assert.equal(Number(await query(yd, 'totalSupply')), 1000000)
  assert.equal(Number(await query(yd, 'balanceOf', admin)), s.reserve)
  for (const u of s.users)
    for (const [token, key] of [
      [usd, 'usdc'],
      [yd, 'yd'],
    ])
      assert.equal(Number(await query(token, 'balanceOf', accounts[u.id])), u[key], u.id + key)
  assert.equal(Number(await query(nexus, 'dao')), s.dao)
  assert.equal(Number(await query(nexus, 'rewards')), s.pool)
  assert.equal(Number(await query(yd, 'balanceOf', nexus.address)), s.dao + s.pool)
  let held = 0,
    inVault = 0
  for (const t of s.tasks.filter((t) => t.lockId)) {
    const id = hash(t.id),
      job = await query(nexus, 'jobs', id)
    assert.equal(Number(job[1]), t.amount)
    assert.equal(Number(job[2]) === 6, !!t.receipt)
    if (!t.receipt) {
      if (t.strategy) inVault += t.amount + (t.injected || 0)
      else held += t.amount
    }
    assert.equal(Number(await query(vault, 'shares', id)), t.shares || 0)
  }
  assert.equal(
    Number(await query(usd, 'balanceOf', nexus.address)),
    held + Number(await query(nexus, 'yieldReserve')),
  )
  assert.equal(Number(await query(usd, 'balanceOf', vault.address)), inVault)
  console.log('PASS 账户、金库、托管、奖励与 DAO 对平', s.ledger.length, '笔流水')
}
const cmd = process.argv[2]
if (cmd === 'preflight') {
  await guard()
  assert(existsSync(file) && one('SELECT 1 FROM scenes WHERE scene=?', scene), '请先 npm run deploy')
  const { nexus, usd, yd, vault } = deployment()
  for (const contract of [nexus, usd, yd, vault])
    assert(await client.getCode({ address: contract.address }), '本机链部署不匹配，请检查状态文件')
  assert.equal((await query(nexus, 'vault')).toLowerCase(), vault.address.toLowerCase())
}
if (cmd === 'compile') {
  const c = compile((await import('solc')).default)
  console.log(Object.keys(c))
}
if (cmd === 'deploy') {
  await deploy()
  await reconcile()
}
if (cmd === 'verify') await reconcile()
if (cmd === 'events') for (const l of await logs()) console.log(l.blockNumber, l.transactionHash, l.args)
if (cmd === 'index') {
  await guard()
  while (true) {
    try {
      await sync()
      await advanceDisputes()
    } catch (e) {
      console.error('链上待核验', e.shortMessage || e.message)
    }
    await new Promise((ok) => setTimeout(ok, 180))
  }
}
