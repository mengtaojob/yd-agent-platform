import { existsSync, readFileSync } from 'node:fs'
import { createPublicClient, erc20Abi, getAddress, http, isAddress, parseEventLogs, type Hex } from 'viem'
import { sepolia } from 'viem/chains'
import { sepoliaConfig } from '../storage/sepolia.mjs'
import { platformTaskAmount, platformTaskLabel, taskEscrowAbi, type ChainTask, type ChainTaskNetwork } from './task-escrow'

// 公开部署地址见 docs/11-本地部署指南.md。
const publicDeployment = {
  ready: true,
  chainId: sepolia.id,
  rehearsal: false,
  yd: '0xbaAf14167c30E3D9d430Ff3a40Ea4d366d610D7A',
  taskEscrow: '0x912FF92Da574115d518FF6eA7cC2f640336176de',
}

/** 为 /api/platform-escrow 读取部署清单并创建 Sepolia 只读客户端。 */
export function platformEscrow() {
  const cfg = sepoliaConfig()
  const path = cfg.deploymentFile
  const deployment = cfg.rehearsal || existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : publicDeployment
  if (
    deployment.ready !== true || deployment.chainId !== sepolia.id ||
    deployment.rehearsal !== cfg.rehearsal || !isAddress(deployment.yd ?? '') ||
    !isAddress(deployment.taskEscrow ?? '')
  ) throw Error('Sepolia 托管部署清单无效。')
  const escrow = getAddress(deployment.taskEscrow)
  const token = getAddress(deployment.yd)
  const rpc = createPublicClient({ chain: sepolia, transport: http(cfg.rpcUrl, { timeout: 7000, retryCount: 0 }), cacheTime: 0 })
  return { escrow, token, rpc, rehearsal: cfg.rehearsal }
}

type Deployment = ReturnType<typeof platformEscrow>

/** 使用 deployment 固定读取区块。传入 task 时依次附带发单人、作者和托管合约的 YD 余额。 */
export async function escrowSnapshot(deployment: Deployment, task?: ChainTask): Promise<ChainTaskNetwork> {
  const { escrow, token, rpc, rehearsal } = deployment
  const [chainId, block] = await Promise.all([rpc.getChainId(), rpc.getBlock()])
  if (chainId !== sepolia.id || !block.hash ||
      await rpc.readContract({ address: escrow, abi: taskEscrowAbi, functionName: 'yd', blockNumber: block.number }) !== token) {
    throw Error('Sepolia 托管合约或代币地址不匹配。')
  }
  const balances = task && await Promise.all([task.owner, task.author, escrow].map(async (account) =>
    (await rpc.readContract({
      address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account], blockNumber: block.number,
    })).toString(),
  ))
  return { escrow, token, rehearsal, block: block.number.toString(), blockHash: block.hash, timestamp: Number(block.timestamp), balances }
}

/** 用 deployment 核对 hash 对应的回执，并与平台任务 task 的发单或结算参数匹配。 */
export async function escrowReceipt(deployment: Deployment, task: ChainTask, hash: Hex) {
  const { escrow, token, rpc, rehearsal } = deployment
  if (task.escrow !== escrow || task.token !== token) return
  const [chainId, receipt, head] = await Promise.all([
    rpc.getChainId(), rpc.getTransactionReceipt({ hash }), rpc.getBlockNumber(),
  ])
  if (chainId !== sepolia.id) return
  if (!rehearsal && head <= receipt.blockNumber) {
    return { pending: true } as const
  }
  const block = await rpc.getBlock({ blockNumber: receipt.blockNumber })
  if (block.hash !== receipt.blockHash) return { pending: true } as const
  if (receipt.status !== 'success' || receipt.to?.toLowerCase() !== escrow.toLowerCase()) return
  const logs = receipt.logs.filter((log) => log.address.toLowerCase() === escrow.toLowerCase())
  // 首次同步匹配 Posted 并登记链上订单号，后续同步匹配 Settled 并登记结算结果。
  if (!task.postHash) {
    if (receipt.from.toLowerCase() !== task.owner.toLowerCase()) return
    const posted = parseEventLogs({ abi: taskEscrowAbi, logs, eventName: 'Posted', strict: true })
      .find(({ args }) => args.owner === task.owner && args.id.toString() === task.preparedId && args.author === task.author &&
        args.token === token && args.amount === platformTaskAmount && args.title === platformTaskLabel(task.id) &&
        args.deadline === block.timestamp + BigInt(task.minutes) * 60n)
    if (posted) return { orderId: posted.args.id.toString(), deadline: Number(posted.args.deadline) } as const
    return
  }
  const settled = parseEventLogs({ abi: taskEscrowAbi, logs, eventName: 'Settled', strict: true })
    .find(({ args }) => args.owner === task.owner && args.id.toString() === task.orderId &&
      args.token === token && args.amount === platformTaskAmount &&
      ((args.state === 2 && receipt.from.toLowerCase() === task.owner.toLowerCase() && args.recipient === task.author) ||
        (args.state === 3 && args.recipient === task.owner)))
  if (settled) return { result: settled.args.state === 2 ? 'paid' : 'refunded' } as const
}
