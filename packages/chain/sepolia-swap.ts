import {
  encodeFunctionData, erc20Abi, parseAbi, parseUnits, zeroAddress, type Address, type PublicClient,
} from 'viem'

// SepoliaSwap 表单支持的双向兑换资产，decimals 用于输入与链上最小单位的换算。
export const swapTokens = {
  yd: { address: '0xbaAf14167c30E3D9d430Ff3a40Ea4d366d610D7A', symbol: 'YD', decimals: 0 },
  usd: { address: '0x792a1BfD475Ba20B200098887b39fFcF6Fd86912', symbol: 'MockUSDC', decimals: 6 },
} as const

export type SwapAsset = keyof typeof swapTokens
// V3 费率单位为百万分之一，3000 表示 0.3%。
export const swapFee = 3000
// 最低收款允许 1% 滑点，100 基点等于 1%。
export const swapSlippageBps = 100n
// 报价从链上区块时间起生效 120 秒。
export const swapQuoteLifetime = 120n

// Sepolia 的 Uniswap V3 单池兑换所用的官方合约地址。
export const uniswapSepolia = {
  factory: '0x0227628f3F023bb0B980b67D528571c95c6DaC1c',
  positions: '0x1238536071E1c677A632429e3655c799b22cDA52',
  quoter: '0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3',
  router: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
} as const

export const factoryAbi = parseAbi([
  'function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)',
])

export const poolAbi = parseAbi([
  'function liquidity() view returns (uint128)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
  'event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)',
])

const quoterAbi = parseAbi([
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160,uint32,uint256)',
])

export const swapRouterAbi = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
  'function multicall(uint256 deadline,bytes[] data) payable returns (bytes[] results)',
])

/** 把页面输入 value 按输入资产 asset 的精度转换成正整数最小单位。 */
export function parseSwapAmount(value: string, asset: SwapAsset) {
  const decimals = swapTokens[asset].decimals
  const pattern = decimals === 0 ? /^\d{1,24}$/ : /^\d{1,24}(\.\d{1,6})?$/
  if (!pattern.test(value)) throw Error(decimals === 0 ? 'YD 只支持整数。' : 'MockUSDC 最多支持六位小数。')
  const units = parseUnits(value, decimals)
  if (units <= 0n) throw Error('请输入大于零的数量。')
  return units
}

/** 用 client 向工厂查询 YD/MockUSDC 的指定费率池，零地址表示池未创建。 */
export async function getSwapPool(client: PublicClient) {
  return client.readContract({
    address: uniswapSepolia.factory, abi: factoryAbi, functionName: 'getPool',
    args: [swapTokens.yd.address, swapTokens.usd.address, swapFee],
  })
}

/** 用 client 查询 owner 的 YD 和 MockUSDC 余额，返回各自的最小单位。 */
export async function swapBalances(client: PublicClient, owner: Address) {
  const balance = (asset: SwapAsset) => client.readContract({
    address: swapTokens[asset].address, abi: erc20Abi, functionName: 'balanceOf', args: [owner],
  })
  const [yd, usd] = await Promise.all([balance('yd'), balance('usd')])
  return { yd, usd }
}

/** 用 client 在同一区块模拟报价。asset 是支付资产，amountIn 是支付量（最小单位）。 */
export async function quoteSwap(client: PublicClient, asset: SwapAsset, amountIn: bigint) {
  const tokenIn = swapTokens[asset].address
  const tokenOut = swapTokens[asset === 'yd' ? 'usd' : 'yd'].address
  const pool = await getSwapPool(client)
  if (pool === zeroAddress) throw Error('Sepolia 兑换池尚未开放。')
  const block = await client.getBlock()
  const { result: [amountOut] } = await client.simulateContract({
    address: uniswapSepolia.quoter, abi: quoterAbi, functionName: 'quoteExactInputSingle',
    args: [{ tokenIn, tokenOut, amountIn, fee: swapFee, sqrtPriceLimitX96: 0n }],
    blockNumber: block.number,
  })
  if (amountOut <= 0n) throw Error('兑换数量太小，无法收到代币。')
  // 最低收款向上取整，避免报价为 1 YD 时最低收款被舍为 0。
  const minimumOut = (amountOut * (10000n - swapSlippageBps) + 9999n) / 10000n
  return { pool, tokenIn, tokenOut, amountIn, amountOut, minimumOut, deadline: block.timestamp + swapQuoteLifetime }
}

/** 将 quote 的兑换条件及收款地址 recipient 编码，供 SepoliaSwap 包进带截止时间的 multicall。 */
export function swapCalldata(quote: Awaited<ReturnType<typeof quoteSwap>>, recipient: Address) {
  const { tokenIn, tokenOut, amountIn, minimumOut } = quote
  return encodeFunctionData({
    abi: swapRouterAbi, functionName: 'exactInputSingle',
    args: [{ tokenIn, tokenOut, amountIn, amountOutMinimum: minimumOut, fee: swapFee, sqrtPriceLimitX96: 0n, recipient }],
  })
}
