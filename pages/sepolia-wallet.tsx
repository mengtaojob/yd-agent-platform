import Head from 'next/head'
import type { GetServerSideProps } from 'next'
import { sepolia } from 'viem/chains'
import { ExternalWallet } from '../apps/web/ExternalWallet'

export const getServerSideProps: GetServerSideProps<{ rehearsal: boolean }> = async () =>
  process.env.YD_WALLET_NETWORK === 'sepolia'
    ? { props: { rehearsal: process.env.YD_SEPOLIA_REHEARSAL === 'yes' } }
    : { notFound: true }

export default function SepoliaWallet({ rehearsal }: { rehearsal: boolean }) {
  const networkName = rehearsal ? 'Sepolia 本机演练网络' : 'Sepolia 测试网'
  return (
    <main>
      <Head><title>YD Nexus · {networkName}钱包</title></Head>
      <h1>{networkName}钱包</h1>
      <ExternalWallet networkId={sepolia.id} networkName={networkName} />
    </main>
  )
}
