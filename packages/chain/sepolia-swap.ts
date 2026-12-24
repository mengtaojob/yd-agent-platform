import {
  encodeFunctionData, erc20Abi, parseAbi, parseUnits, zeroAddress, type Address, type PublicClient,
} from 'viem'

export const swapTokens = {
  yd: { address: '0xbaAf14167c30E3D9d430Ff3a40Ea4d366d610D7A', symbol: 'YD', decimals: 0 },
  usd: { address: '0x792a1BfD475Ba20B200098887b39fFcF6Fd86912', symbol: 'MockUSDC', decimals: 6 },
} as const

export type SwapAsset = keyof typeof swapTokens
export const swapFee = 3000
export const swapSlippageBps = 100n
export const swapQuoteLifetime = 120n

// Official Ethereum Sepolia deployment for the V3 single-pool path.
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

export function parseSwapAmount(value: string, asset: SwapAsset) {
  const decimals = swapTokens[asset].decimals
  const pattern = decimals === 0 ? /^\d{1,24}$/ : /^\d{1,24}(\.\d{1,6})?$/
  if (!pattern.test(value)) throw Error(decimals === 0 ? 'YD 只支持整数。' : 'MockUSDC 最多支持六位小数。')
  const units = parseUnits(value, decimals)
  if (units <= 0n) throw Error('请输入大于零的数量。')
  return units
}

export async function getSwapPool(client: PublicClient) {
  return client.readContract({
    address: uniswapSepolia.factory, abi: factoryAbi, functionName: 'getPool',
    args: [swapTokens.yd.address, swapTokens.usd.address, swapFee],
  })
}

export async function swapBalances(client: PublicClient, owner: Address) {
  const balance = (asset: SwapAsset) => client.readContract({
    address: swapTokens[asset].address, abi: erc20Abi, functionName: 'balanceOf', args: [owner],
  })
  const [yd, usd] = await Promise.all([balance('yd'), balance('usd')])
  return { yd, usd }
}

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
  // Round the minimum up so a one-unit YD quote cannot become a zero-unit minimum.
  const minimumOut = (amountOut * (10000n - swapSlippageBps) + 9999n) / 10000n
  return { pool, tokenIn, tokenOut, amountIn, amountOut, minimumOut, deadline: block.timestamp + swapQuoteLifetime }
}

export function swapCalldata(quote: Awaited<ReturnType<typeof quoteSwap>>, recipient: Address) {
  const { tokenIn, tokenOut, amountIn, minimumOut } = quote
  return encodeFunctionData({
    abi: swapRouterAbi, functionName: 'exactInputSingle',
    args: [{ tokenIn, tokenOut, amountIn, amountOutMinimum: minimumOut, fee: swapFee, sqrtPriceLimitX96: 0n, recipient }],
  })
}
