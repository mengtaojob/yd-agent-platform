import { parseAbi, type Address, type Hex } from 'viem'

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

export const platformTaskAmount = 1n
export const platformTaskLabel = (id: string) => 'YD Nexus ' + id

export type ChainTask = {
  id: string
  owner: Address
  author: Address
  escrow: Address
  token: Address
  title: string
  brief: string
  minutes: number
  preparedId: string | null
  postHash: Hex | null
  settleHash: Hex | null
  orderId: string | null
  deadline: number | null
  delivery: string | null
  result: 'paid' | 'refunded' | null
}

export type ChainTaskNetwork = {
  escrow: Address
  token: Address
  block: string
  blockHash: Hex
  timestamp: number
  rehearsal: boolean
  balances?: string[]
}
