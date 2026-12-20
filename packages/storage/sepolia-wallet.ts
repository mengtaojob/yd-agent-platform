import { mkdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Row } from '../domain/model'
import { sepoliaConfig } from './sepolia.mjs'

let database: DatabaseSync

export function sepoliaWalletStore() {
  if (!database) {
    const { directory } = sepoliaConfig()
    mkdirSync(directory, { recursive: true })
    database = new DatabaseSync(directory + '/wallet.sqlite')
    database.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;')
    database.exec(readFileSync('packages/storage/wallet.sql', 'utf8'))
  }
  return {
    one: (query: string, ...params: (string | number)[]) =>
      database.prepare(query).get(...params) as Row | undefined,
    sql: (query: string, ...params: (string | number)[]) =>
      database.prepare(query).run(...params),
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
