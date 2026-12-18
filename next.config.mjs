export default {
  distDir: process.env.YD_TEST_BUILD === 'yes' ? '.next-test' : '.next',
  devIndicators: false,
  poweredByHeader: false,
  experimental: { cpus: 4 },
}
