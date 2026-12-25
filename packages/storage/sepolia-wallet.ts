import { mkdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Row } from '../domain/model'
import { sepoliaConfig } from './sepolia.mjs'

let database: DatabaseSync

/** 延迟打开 Sepolia 预览钱包库，供 /api/wallet 登录与文案交付接口共用。 */
export function sepoliaWalletStore() {
  if (!database) {
    const { directory } = sepoliaConfig()
    mkdirSync(directory, { recursive: true })
    database = new DatabaseSync(directory + '/wallet.sqlite')
    database.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;')
    database.exec(readFileSync('packages/storage/wallet.sql', 'utf8'))
  }
  return {
    // query 为 SQL，params 按占位符顺序绑定；one 读首行，sql 执行写入。
    one: (query: string, ...params: (string | number)[]) =>
      database.prepare(query).get(...params) as Row | undefined,
    sql: (query: string, ...params: (string | number)[]) =>
      database.prepare(query).run(...params),
    // fn 是需要持写锁执行的同步操作，失败时统一回滚。
    tx<T>(fn: () => T): T {
      database.exec('BEGIN IMMEDIATE')
      try {
        const result = fn()
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
  }
}
