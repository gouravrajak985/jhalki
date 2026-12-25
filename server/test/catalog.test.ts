import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { devVerifier } from '../src/google.ts'
import { addSampleTitles } from '../src/sample.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let app: Awaited<ReturnType<typeof buildApp>>
let token: string

before(async () => {
  db = await openDb()
  await addSampleTitles(db)
  await addSampleTitles(db) // Running twice must not duplicate anything.
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos: new VideoStore(db, tmpdir()), mediaSecret: 'test' })
  token = await login('viewer')
})
after(async () => {
  await app.close()
  await db.close()
})

async function login(name: string) {
  const res = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${name}@test.dev` } })
  return res.json().token as string
}
async function call(method: 'GET' | 'PUT' | 'DELETE', url: string, as = token) {
  const res = await app.inject({ method, url, headers: { authorization: `Bearer ${as}` } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
const find = async (q: string) => (await call('GET', `/search?q=${encodeURIComponent(q)}`)).body.items

test('home needs login and returns featured titles and rows', async () => {
  assert.equal((await app.inject({ url: '/home' })).statusCode, 401)
  const { status, body } = await call('GET', '/home')
  assert.equal(status, 200)
  assert.ok(body.featured.length > 0)
  assert.equal(body.rows.find((r: any) => r.id === 'latest').items.length, 12)
  assert.ok(body.rows.every((r: any) => r.items.length > 0))
  assert.equal(body.rows.some((r: any) => r.id === 'watchlist'), false)
})

test('search matches name, genre and language, and treats symbols as plain text', async () => {
  assert.deepEqual((await find('last lo')).map((t: any) => t.name), ['Last Local'])
  assert.equal((await find('horror')).length, 2)
  assert.equal((await find('tamil')).length, 1)
  assert.equal((await find('%')).length, 0)
  assert.equal((await call('GET', '/search?kind=movie')).body.items.every((t: any) => t.kind === 'movie'), true)
})

test('a series lists episodes in order; a movie has one', async () => {
  const [series] = await find('Last Local')
  const { body } = await call('GET', `/titles/${series.id}`)
  assert.equal(body.episodes.length, 14)
  assert.deepEqual(body.episodes.slice(7, 9).map((e: any) => [e.season, e.number]), [[1, 8], [2, 1]])
  assert.equal(body.episodes[0].isFree, true)
  const [movie] = await find('The Lift')
  assert.equal((await call('GET', `/titles/${movie.id}`)).body.episodes.length, 1)
})

test('watchlist is per user and safe to repeat', async () => {
  const [t] = await find('Room 404')
  const other = await login('second')
  assert.equal((await call('PUT', `/watchlist/${t.id}`)).status, 204)
  assert.equal((await call('PUT', `/watchlist/${t.id}`)).status, 204)
  assert.equal((await call('GET', '/watchlist')).body.items.length, 1)
  assert.equal((await call('GET', `/titles/${t.id}`)).body.title.inWatchlist, true)
  assert.equal((await call('GET', '/watchlist', other)).body.items.length, 0)
  assert.equal((await call('GET', '/home')).body.rows[0].id, 'watchlist')
  assert.equal((await call('DELETE', `/watchlist/${t.id}`)).status, 204)
  assert.equal((await call('GET', '/watchlist')).body.items.length, 0)
})

test('titles that are not live, or whose publisher is banned, disappear everywhere', async () => {
  const [t] = await find('Dead Drop')
  await call('PUT', `/watchlist/${t.id}`)
  for (const status of ['draft', 'in_review', 'rejected', 'unpublished', 'banned']) {
    await db.query('UPDATE titles SET status = $2 WHERE id = $1', [t.id, status])
    assert.equal((await find('Dead Drop')).length, 0, status)
    assert.equal((await call('GET', `/titles/${t.id}`)).status, 404)
    assert.equal((await call('PUT', `/watchlist/${t.id}`)).status, 404)
    assert.equal((await call('GET', '/watchlist')).body.items.length, 0)
    assert.equal(JSON.stringify((await call('GET', '/home')).body).includes('Dead Drop'), false)
  }
  await db.query(`UPDATE titles SET status = 'live' WHERE id = $1`, [t.id])
  await db.query(`UPDATE users SET banned_at = now() WHERE google_sub = 'sample-publisher'`)
  assert.equal((await find('')).length, 0)
  assert.deepEqual((await call('GET', '/home')).body, { featured: [], rows: [] })
})

test('the database refuses a reel over 60 seconds', async () => {
  const [t] = await db.query('SELECT id FROM titles LIMIT 1')
  await assert.rejects(
    db.query(`INSERT INTO episodes (title_id, number, name, duration_ms) VALUES ($1, 99, 'x', 60001)`, [t!.id]),
  )
})
