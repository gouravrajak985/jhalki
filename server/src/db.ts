import { mkdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'

export type Row = Record<string, any>
export type Query = <T = Row>(sql: string, params?: unknown[]) => Promise<T[]>
export interface Db {
  query: Query
  tx<T>(fn: (query: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')

/** Real PostgreSQL when a URL is given; otherwise PostgreSQL embedded in this process. */
export async function openDb(opts: { url?: string; dir?: string } = {}): Promise<Db> {
  return opts.url ? openServer(opts.url) : openEmbedded(opts.dir)
}

async function openEmbedded(dir?: string): Promise<Db> {
  if (dir) mkdirSync(dir, { recursive: true })
  const lite = new PGlite(dir)
  await lite.exec(schema)
  return {
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any,
    tx: (fn) =>
      lite.transaction((t) => fn(async (sql, params) => (await t.query(sql, params as any[])).rows as any)) as any,
    close: () => lite.close(),
  }
}

async function openServer(url: string): Promise<Db> {
  const pool = new pg.Pool({ connectionString: url })
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (err) => console.error('database connection lost', err.message))
  await pool.query(schema)
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async tx(fn) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await fn(async (sql, params) => (await client.query(sql, params)).rows)
        await client.query('COMMIT')
        return result
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {})
        throw err
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}
