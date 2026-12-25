export default {
  // 测试构建独立写入 .next-test，避免覆盖日常开发产物。
  distDir: process.env.YD_TEST_BUILD === 'yes' ? '.next-test' : '.next',
  devIndicators: false,
  poweredByHeader: false,
  // 限制构建使用的 CPU 并发。
  experimental: { cpus: 4 },
}
