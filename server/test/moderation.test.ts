import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { devVerifier } from '../src/google.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let app: Awaited<ReturnType<typeof buildApp>>
let dir: string
let series: string
let draft: string
const tokens: Record<string, string> = {}
const ids: Record<string, string> = {}
const call = async (method: 'GET' | 'POST', url: string, who: string, payload?: any) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${tokens[who]}` } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
const visible = async () => (await call('GET', `/titles/${series}`, 'viewer')).status
const act = (action: string, reason?: string) => call('POST', `/admin/titles/${series}/status`, 'admin', { action, reason })

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'moderation-test-'))
  db = await openDb()
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos: new VideoStore(db, dir), mediaSecret: 'test', adminEmails: ['admin@test.dev'] })
  for (const who of ['admin', 'viewer', 'pub']) {
    const res = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${who}@test.dev` } })
    tokens[who] = res.json().token
    ids[who] = res.json().user.id
  }
  await db.query(`UPDATE users SET role = 'publisher' WHERE id = $1`, [ids.pub])
  const add = async (name: string, status: string) =>
    (await db.query(
      `INSERT INTO titles (publisher_id, kind, name, synopsis, genre, language, age_rating, poster_colors, status, published_at)
       VALUES ($1, 'series', $2, 's', 'Drama', 'Hindi', 'U', '{#000000,#111111}', $3, now()) RETURNING id`, [ids.pub, name, status]))[0]!.id
  series = await add('Long Road', 'live')
  draft = await add('Private Draft', 'draft')
  await db.query(`INSERT INTO episodes (title_id, number, name, duration_ms, status) VALUES ($1, 1, 'One', 1000, 'live'), ($1, 2, 'Two', 1000, 'in_review')`, [series])
  await db.query('INSERT INTO title_reviews (title_id) VALUES ($1)', [series])
})
after(async () => {
  await app.close()
  await db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('only admins reach the admin pages', async () => {
  for (const url of ['/admin/overview', '/admin/titles', `/admin/titles/${series}`, `/admin/users/${ids.pub}`]) {
    assert.equal((await call('GET', url, 'pub')).status, 403, url)
    assert.equal((await call('GET', url, 'admin')).status, 200, url)
  }
  assert.equal((await call('POST', `/admin/titles/${series}/status`, 'pub', { action: 'ban', reason: 'nope' })).status, 403)
  assert.equal((await call('POST', `/admin/titles/${series}/featured`, 'pub', { featured: true })).status, 403)
})

test('the overview counts what is waiting, and drafts stay private', async () => {
  assert.deepEqual((await call('GET', '/admin/overview', 'admin')).body, { reviews: 1, applications: 0, liveTitles: 1, reports: 0, users: 3, owed: 0 })
  assert.deepEqual((await call('GET', '/admin/titles', 'admin')).body.items.map((t: any) => t.name), ['Long Road'])
  assert.equal((await call('GET', '/admin/titles?q=zzz', 'admin')).body.items.length, 0)
  assert.equal((await call('GET', '/admin/titles?q=pub@test', 'admin')).body.items.length, 1)
})

test('unpublish, ban and restore change what viewers see and tell the publisher why', async () => {
  assert.equal((await act('unpublish')).body.code, 'REASON_REQUIRED')
  assert.equal((await act('restore')).body.code, 'WRONG_STATUS')
  await call('POST', `/admin/titles/${series}/featured`, 'admin', { featured: true })
  assert.equal((await call('GET', '/home', 'viewer')).body.featured.length, 1)

  assert.equal((await act('unpublish', 'Music rights are unclear.')).status, 204)
  assert.equal(await visible(), 404)
  assert.equal((await call('GET', '/admin/overview', 'admin')).body.reviews, 0)
  assert.equal((await call('GET', `/publisher/titles/${series}`, 'pub')).body.title.statusReason, 'Music rights are unclear.')
  assert.equal((await call('POST', `/publisher/titles/${series}/episodes`, 'pub', { season: 1 })).body.code, 'TITLE_LOCKED')
  assert.equal((await call('POST', `/admin/titles/${series}/featured`, 'admin', { featured: true })).body.code, 'NOT_LIVE')

  assert.equal((await act('ban', 'Copied from a film.')).status, 204)
  assert.equal((await act('unpublish', 'again')).body.code, 'WRONG_STATUS')
  assert.equal((await act('restore')).status, 204)
  assert.equal(await visible(), 200)
  assert.equal((await call('GET', '/home', 'viewer')).body.featured.length, 0)

  const { items } = (await call('GET', '/notifications', 'pub')).body
  assert.deepEqual(items.map((n: any) => n.kind), ['title_restored', 'title_banned', 'title_unpublished'])
  assert.equal(items[0].art.name, 'Long Road')
})

test('a draft cannot be moderated, and owners and yourself are marked as locked', async () => {
  assert.equal((await call('POST', `/admin/titles/${draft}/status`, 'admin', { action: 'ban', reason: 'why' })).body.code, 'WRONG_STATUS')
  assert.equal((await call('GET', `/admin/users/${ids.admin}`, 'admin')).body.user.locked, true)
  const { user } = (await call('GET', `/admin/users/${ids.pub}`, 'admin')).body
  assert.deepEqual([user.locked, user.liveTitles, user.pageUrl], [false, 1, null])
})
