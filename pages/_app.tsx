import '../apps/web/site.css'
import type { AppProps } from 'next/app'
/** Pages Router 的全局入口。Component 是当前页面，pageProps 为该页面预加载的属性。 */
export default function App({ Component, pageProps }: AppProps) {
  return <Component {...pageProps} />
}
