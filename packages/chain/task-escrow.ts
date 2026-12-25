import { parseAbi, type Address, type Hex } from 'viem'

// 对应 contracts/TaskEscrow.sol，供 TaskWallet、PlatformTasks 及平台同步接口读写。
export const taskEscrowAbi = parseAbi([
  'function count(address) view returns (uint256)',
  'function tasks(address,uint256) view returns (address,uint64,uint8,address,uint256,string)',
  'function yd() view returns (address)',
  'function post(uint256,address,address,uint256,uint64,string)',
  'function accept(uint256)',
  'function refund(address,uint256)',
  'event Posted(address indexed owner,uint256 indexed id,address indexed author,address token,uint256 amount,uint64 deadline,string title)',
  'event Settled(address indexed owner,uint256 indexed id,address indexed recipient,address token,uint256 amount,uint8 state)',
])

// 平台任务固定托管 1 YD，YD 的合约精度为 0。
export const platformTaskAmount = 1n
/** 将平台任务 ID id 编入链上标题，供 escrowReceipt 核对发单事件。 */
export const platformTaskLabel = (id: string) => 'YD Nexus ' + id

// 对应 platform_chain_tasks 持久化记录，供 API 与 PlatformTasks 共享。
export type ChainTask = {
  id: string
  owner: Address
  author: Address
  escrow: Address
  token: Address
  title: string
  brief: string
  // 发单时转为秒传入合约，合约据此计算截止时间。
  minutes: number
  // 待提交的链上序号；orderId 是从 Posted 确认的实际序号。
  preparedId: string | null
  postHash: Hex | null
  settleHash: Hex | null
  orderId: string | null
  // 链上截止时间为 Unix 秒。
  deadline: number | null
  delivery: string | null
  result: 'paid' | 'refunded' | null
}

// escrowSnapshot 返回的同一区块数据，供交易前余额检查。
export type ChainTaskNetwork = {
  escrow: Address
  token: Address
  block: string
  blockHash: Hex
  timestamp: number
  rehearsal: boolean
  // 顺序为发单人、作者、托管合约，均为 YD 最小单位的字符串。
  balances?: string[]
}
