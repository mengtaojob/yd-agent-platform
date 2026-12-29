import {
  erc20Abi,
  isAddressEqual,
  parseAbi,
  parseEventLogs,
  zeroAddress,
  type Address,
  type PublicClient,
  type TransactionReceipt,
} from 'viem'
import {
  getSwapPool,
  poolAbi,
  swapBalances,
  swapFee,
  swapTokens,
  uniswapSepolia,
  type SwapAsset,
} from './sepolia-swap'

export const manager = uniswapSepolia.positions
export const positionAbi = parseAbi([
  'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline) params) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
  'event IncreaseLiquidity(uint256 indexed tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
  'event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)',
])

export async function liquidityState(client: PublicClient, owner: Address) {
  const pool = await getSwapPool(client)
  if (pool === zeroAddress) throw Error('未找到 Sepolia 兑换池。')
  const allowance = (asset: SwapAsset) =>
    client.readContract({
      address: swapTokens[asset].address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [owner, manager],
    })
  const [balances, usd, yd, [price]] = await Promise.all([
    swapBalances(client, owner),
    allowance('usd'),
    allowance('yd'),
    client.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' }),
  ])
  if (!price) throw Error('兑换池尚未初始化。')
  return { pool, balances, approved: { usd, yd }, price }
}

// 全范围近似等值配对。池价按 YD / MockUSDC 最小单位编码，向上取整到 0.000001 MockUSDC。
export function depositAmounts(yd: bigint, price: bigint) {
  const square = price * price
  const usd = ((yd << 192n) + square - 1n) / square
  return { usd, yd }
}

export type Deposit = ReturnType<typeof depositAmounts>
export function mintCall(owner: Address, amounts: Deposit, timestamp: bigint) {
  // 0.3% 池的 tick 间距为 60。最低投入向上取整，避免小额 YD 的保护值变成零。
  const minimum = (amount: bigint) => (amount * 99n + 99n) / 100n
  return {
    address: manager,
    abi: positionAbi,
    functionName: 'mint',
    args: [
      {
        token0: swapTokens.usd.address,
        token1: swapTokens.yd.address,
        fee: swapFee,
        tickLower: -887220,
        tickUpper: 887220,
        amount0Desired: amounts.usd,
        amount1Desired: amounts.yd,
        amount0Min: minimum(amounts.usd),
        amount1Min: minimum(amounts.yd),
        recipient: owner,
        deadline: timestamp + 300n,
      },
    ],
  } as const
}

// 只有同一仓位的铸造和入金事件同时出现，才将实际投入记为成功。
export function mintedPosition(receipt: TransactionReceipt, owner: Address) {
  const logs = receipt.logs.filter((log) => isAddressEqual(log.address, manager))
  const transfer = parseEventLogs({ abi: positionAbi, logs, eventName: 'Transfer' }).find(
    ({ args }) => args.from === zeroAddress && isAddressEqual(args.to, owner),
  )
  return parseEventLogs({ abi: positionAbi, logs, eventName: 'IncreaseLiquidity' }).find(
    ({ args }) => args.tokenId === transfer?.args.tokenId && args.liquidity > 0n,
  )?.args
}
