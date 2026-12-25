import {
  erc20Abi, parseAbi, parseEther, parseEventLogs, type Address, type PublicClient, type TransactionReceipt,
} from 'viem'
import { sepolia } from 'viem/chains'

// Aave V3 Sepolia 地址来源：https://github.com/aave-dao/aave-address-book/blob/main/src/AaveV3Sepolia.sol
export const aaveSepolia = {
  provider: '0x012bAC54348C0E635dCAc9D5FB99f06F24136C9A',
  pool: '0x6Ae43d3271ff6888e7Fc43Fd7321a503ff738951',
  dataProvider: '0x3e9708d80f7B3e43118013075F7e95CE3AB31F31',
  gateway: '0x387d311e47e80b498169e6fb51d3193167d89F7D',
  weth: '0xC558DBdd856501FCd9aaF1E62eae57A9F0629a3c',
  aWeth: '0x5b071b590a59395fE4025A0Ccc1FcC931AAc1830',
} as const

// 对应 SepoliaAave.run：存入时 pool 为资金池，onBehalfOf 为 aWETH 接收地址，referralCode 为推荐码（页面传 0）。
export const aaveGatewayAbi = parseAbi([
  'function getWETHAddress() view returns (address)',
  // 存入的 ETH 数量通过交易 value 传入，单位为 wei。
  'function depositETH(address pool,address onBehalfOf,uint16 referralCode) payable',
  // 提取时 pool 为资金池，amount 为提取量（wei），to 为原生 ETH 接收地址。
  'function withdrawETH(address pool,uint256 amount,address to)',
])

const addressProviderAbi = parseAbi(['function getPool() view returns (address)'])
const dataProviderAbi = parseAbi([
  'function getReserveTokensAddresses(address asset) view returns (address aTokenAddress,address stableDebtTokenAddress,address variableDebtTokenAddress)',
])
const poolEvents = parseAbi([
  'event Supply(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint16 indexed referralCode)',
  'event Withdraw(address indexed reserve,address indexed user,address indexed to,uint256 amount)',
])

export type AaveAction = 'supply' | 'withdraw'

/** 将页面输入的 ETH 字符串 value 校验并转换为正整数 wei。 */
export function parseAaveAmount(value: string) {
  if (!/^\d{1,24}(\.\d{1,18})?$/.test(value)) throw Error('请输入有效的 ETH 数量，最多 18 位小数。')
  const amount = parseEther(value)
  if (amount <= 0n) throw Error('数量必须大于零。')
  return amount
}

/** 用只读客户端 client 核对当前网络及资金池、网关和 WETH 储备，供页面提交前检查。 */
export async function checkSepoliaAave(client: PublicClient) {
  if (await client.getChainId() !== sepolia.id) throw Error('请将钱包切换到 Sepolia。')
  const [pool, weth, [aToken]] = await Promise.all([
    client.readContract({ address: aaveSepolia.provider, abi: addressProviderAbi, functionName: 'getPool' }),
    client.readContract({ address: aaveSepolia.gateway, abi: aaveGatewayAbi, functionName: 'getWETHAddress' }),
    client.readContract({
      address: aaveSepolia.dataProvider, abi: dataProviderAbi, functionName: 'getReserveTokensAddresses',
      args: [aaveSepolia.weth],
    }),
  ])
  if (pool !== aaveSepolia.pool || weth !== aaveSepolia.weth || aToken !== aaveSepolia.aWeth) {
    throw Error('Aave Sepolia 合约或 WETH 储备不匹配。')
  }
}

/** 用 client 查询 owner 钱包的 ETH 与 aWETH 余额，返回值均为 18 位精度的最小单位。 */
export async function aaveBalances(client: PublicClient, owner: Address) {
  const [eth, supplied] = await Promise.all([
    client.getBalance({ address: owner }),
    client.readContract({ address: aaveSepolia.aWeth, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
  ])
  return { eth, supplied }
}

/** 从 receipt 核对网关调用与资金池日志，返回 owner 执行 action 的 amount（wei）。无匹配时返回 undefined。 */
export function readAaveReceipt(receipt: TransactionReceipt, owner: Address, action: AaveAction, amount: bigint) {
  if (receipt.status !== 'success' ||
      receipt.from.toLowerCase() !== owner.toLowerCase() ||
      receipt.to?.toLowerCase() !== aaveSepolia.gateway.toLowerCase()) return
  const logs = receipt.logs.filter((log) => log.address.toLowerCase() === aaveSepolia.pool.toLowerCase())
  if (action === 'supply') {
    return parseEventLogs({ abi: poolEvents, eventName: 'Supply', logs }).find(({ args }) =>
      args.reserve === aaveSepolia.weth && args.user === aaveSepolia.gateway &&
      args.onBehalfOf === owner && args.amount === amount,
    )?.args.amount
  }
  // 网关先收取钱包的 aWETH，再从资金池取出 WETH 并在同笔交易中解包成 ETH。
  const burned = parseEventLogs({
    abi: erc20Abi, eventName: 'Transfer',
    logs: receipt.logs.filter((log) => log.address.toLowerCase() === aaveSepolia.aWeth.toLowerCase()),
  }).some(({ args }) => args.from === owner && args.to === aaveSepolia.gateway && args.value === amount)
  if (burned) {
    return parseEventLogs({ abi: poolEvents, eventName: 'Withdraw', logs }).find(({ args }) =>
      args.reserve === aaveSepolia.weth && args.user === aaveSepolia.gateway &&
      args.to === aaveSepolia.gateway && args.amount === amount,
    )?.args.amount
  }
}
