import {
  erc20Abi,
  isAddressEqual,
  maxUint128,
  parseAbi,
  zeroAddress,
  type Address,
  type PublicClient,
} from 'viem'
import { manager, positionAbi } from './sepolia-liquidity'
import { getSwapPool, poolAbi, swapFee, swapTokens } from './sepolia-swap'

export const holdingsAbi = parseAbi([
  'function tokenOfOwnerByIndex(address owner,uint256 index) view returns (uint256)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function positions(uint256 tokenId) view returns (uint96,address,address,address,uint24,int24,int24,uint128,uint256,uint256,uint128,uint128)',
  'function collect((uint256 tokenId,address recipient,uint128 amount0Max,uint128 amount1Max) params) payable returns (uint256,uint256)',
  'function decreaseLiquidity((uint256 tokenId,uint128 liquidity,uint256 amount0Min,uint256 amount1Min,uint256 deadline) params) payable returns (uint256,uint256)',
])
const contract = { address: manager, abi: holdingsAbi }
export const pageSize = 8
export const collectArgs = (tokenId: bigint, recipient: Address) => ({
  tokenId,
  recipient,
  amount0Max: maxUint128,
  amount1Max: maxUint128,
})

export async function readPosition(
  client: PublicClient,
  owner: Address,
  tokenId: bigint,
  blockNumber: bigint,
) {
  const base = { ...contract, blockNumber }
  const [, , token0, token1, fee, lower, upper, liquidity, , , owed0, owed1] = await client.readContract(
    { ...base, functionName: 'positions', args: [tokenId] },
  )
  if (
    !isAddressEqual(token0, swapTokens.usd.address) ||
    !isAddressEqual(token1, swapTokens.yd.address) ||
    fee !== swapFee
  )
    return
  // eth_call 直接取合约实际舍入的结果，不能按显示价格把整枚 YD 四舍五入。
  const [principal, claim] = await Promise.all([
    liquidity === 0n
      ? ([0n, 0n] as const)
      : client
          .simulateContract({
            ...base,
            account: owner,
            functionName: 'decreaseLiquidity',
            args: [{ tokenId, liquidity, amount0Min: 0n, amount1Min: 0n, deadline: 2n ** 256n - 1n }],
          })
          .then((r) => r.result),
    client
      .simulateContract({
        ...base,
        account: owner,
        functionName: 'collect',
        args: [collectArgs(tokenId, owner)],
      })
      .then((r) => r.result),
  ])
  return { tokenId, lower, upper, liquidity, principal, claim, hasOwed: owed0 > 0n || owed1 > 0n }
}
export type Holding = NonNullable<Awaited<ReturnType<typeof readPosition>>>

export async function readHoldings(client: PublicClient, owner: Address, page: number) {
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 })
  const [pool, count] = await Promise.all([
    getSwapPool(client),
    client.readContract({
      address: manager,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [owner],
      blockNumber,
    }),
  ])
  if (pool === zeroAddress) throw Error('未找到项目兑换池。')
  const offset = BigInt(page * pageSize)
  const size = Math.min(pageSize, Number(count - offset))
  const ids = Array.from({ length: size }, (_, i) =>
    client.readContract({
      ...contract,
      functionName: 'tokenOfOwnerByIndex',
      args: [owner, count - 1n - offset - BigInt(i)],
      blockNumber,
    }),
  )
  const [active, [price, tick], results] = await Promise.all([
    client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity', blockNumber }),
    client.readContract({ address: pool, abi: poolAbi, functionName: 'slot0', blockNumber }),
    Promise.allSettled(ids.map(async (id) => readPosition(client, owner, await id, blockNumber))),
  ])
  const positions = results.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []))
  return {
    blockNumber,
    pool,
    active,
    price,
    tick,
    positions,
    failed: results.filter((r) => r.status === 'rejected').length,
    more: count > offset + BigInt(pageSize),
  }
}

// 新仓位只查最近 100 个区块；旧仓位用指定区块的 ownerOf 定位首次铸造，避免超出 RPC 日志范围。
export async function initialDeposit(client: PublicClient, tokenId: bigint, block: bigint) {
  const find = async (fromBlock: bigint, toBlock: bigint) => {
    const logs = await client.getLogs({
      address: manager,
      event: positionAbi[2],
      args: { from: zeroAddress, tokenId },
      fromBlock,
      toBlock,
    })
    return logs[0]?.blockNumber
  }
  let first = await find(block > 99n ? block - 99n : 0n, block)
  if (!first) {
    let lo = 0n,
      hi = block
    while (hi - lo > 1n) {
      const mid = (lo + hi) / 2n
      try {
        await client.readContract({
          ...contract,
          functionName: 'ownerOf',
          args: [tokenId],
          blockNumber: mid,
        })
        hi = mid
      } catch (error) {
        if (!(error instanceof Error) || !/revert|returned no data/i.test(error.message)) throw error
        lo = mid
      }
    }
    first = await find(hi, hi)
  }
  if (!first) throw Error('未找到首次投入记录。')
  const [log] = await client.getLogs({
    address: manager,
    event: positionAbi[1],
    args: { tokenId },
    fromBlock: first,
    toBlock: first,
    strict: true,
  })
  if (!log) throw Error('未找到首次投入记录。')
  return { amounts: [log.args.amount0, log.args.amount1] as const, hash: log.transactionHash }
}
