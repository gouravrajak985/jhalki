import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { devVerifier } from '../src/google.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let app: Awaited<ReturnType<typeof buildApp>>
const tokens: Record<string, string> = {}
const ids: Record<string, string> = {}
const titles: Record<string, string> = {}
const episodes: Record<string, string> = {}
const call = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: any) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${tokens[who]}` } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
const inbox = async (who: string, kind: string) => (await call(who, 'GET', '/notifications')).body.items.filter((n: any) => n.kind === kind)
const reported = async () => (await call('admin', 'GET', '/admin/reports')).body.items

before(async () => {
  db = await openDb()
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos: new VideoStore(db, tmpdir()), mediaSecret: 'test', adminEmails: ['admin@test.dev'] })
  for (const who of ['admin', 'ann', 'ben', 'cat', 'pub1', 'pub2']) {
    const res = (await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${who}@test.dev` } })).json()
    tokens[who] = res.token
    ids[who] = res.user.id
  }
  await db.query(`UPDATE users SET role = 'publisher' WHERE email LIKE 'pub%'`)
  for (const [name, who] of [['One', 'pub1'], ['Two', 'pub2'], ['Three', 'pub2']] as const) {
    titles[name] = (await db.query(
      `INSERT INTO titles (publisher_id, kind, name, genre, language, age_rating, status, published_at, featured) VALUES ($1, 'series', $2, 'Drama', 'Hindi', 'U', 'live', now(), true) RETURNING id`, [ids[who], name]))[0]!.id
    episodes[name] = (await db.query(`INSERT INTO episodes (title_id, number, name, duration_ms, status, is_free) VALUES ($1, 1, 'Pilot', 60000, 'live', true) RETURNING id`, [titles[name]]))[0]!.id
  }
})
after(async () => {
  await app.close()
  await db.close()
})

test('a blocked publisher disappears for that viewer only, and comes back when unblocked', async () => {
  const names = async (who: string) => {
    const home = (await call(who, 'GET', '/home')).body
    const search = (await call(who, 'GET', '/search?q=')).body.items
    const more = (await call(who, 'GET', `/titles/${titles.One}`)).body.more
    const rows = Object.fromEntries(home.rows.map((r: any) => [r.id, r.items.map((t: any) => t.name)]))
    return { featured: home.featured.map((t: any) => t.name).sort(), latest: rows.latest.sort(), genre: rows['genre:Drama'].sort(), watchlist: rows.watchlist ?? [], resume: rows.continue ?? [], search: search.map((t: any) => t.name).sort(), more: more.map((t: any) => t.name).sort() }
  }
  await call('ann', 'PUT', `/watchlist/${titles.Two}`)
  await call('ann', 'PUT', `/episodes/${episodes.Two}/progress`, { positionMs: 5000 })
  const all = { featured: ['One', 'Three', 'Two'], latest: ['One', 'Three', 'Two'], genre: ['One', 'Three', 'Two'], watchlist: ['Two'], resume: ['Two'], search: ['One', 'Three', 'Two'], more: ['Three', 'Two'] }
  assert.deepEqual(await names('ann'), all)

  assert.equal((await call('ann', 'GET', `/titles/${titles.Two}`)).body.title.publisherId, ids.pub2)
  assert.equal((await call('ann', 'GET', `/publishers/${ids.pub2}`)).body.titles.length, 2)
  assert.equal((await call('ann', 'PUT', `/blocks/${ids.pub2}`)).status, 204)
  assert.equal((await call('ann', 'PUT', `/blocks/${ids.pub2}`)).status, 204)
  assert.deepEqual(await names('ann'), { featured: ['One'], latest: ['One'], genre: ['One'], watchlist: [], resume: [], search: ['One'], more: [] })
  assert.equal((await call('ann', 'GET', '/watchlist')).body.items.length, 0)
  assert.equal((await call('ann', 'GET', `/titles/${titles.Two}`)).body.code, 'BLOCKED')
  assert.deepEqual((await names('ben')).search, all.search)

  const page = (await call('ann', 'GET', `/publishers/${ids.pub2}`)).body
  assert.deepEqual([page.blocked, page.titles.length], [true, 0])
  assert.deepEqual((await call('ann', 'GET', '/blocks')).body.items, [{ id: ids.pub2, name: 'pub2' }])

  assert.equal((await call('ann', 'DELETE', `/blocks/${ids.pub2}`)).status, 204)
  assert.deepEqual(await names('ann'), all)
})

test('nobody can block themselves, and viewers have no public page', async () => {
  assert.equal((await call('pub1', 'PUT', `/blocks/${ids.pub1}`)).body.code, 'CANNOT_BLOCK_SELF')
  assert.equal((await call('ann', 'GET', `/publishers/${ids.ben}`)).status, 404)
  assert.equal((await call('ann', 'PUT', `/blocks/${titles.One}`)).status, 404)
})

test('new episodes of a blocked publisher are not announced', async () => {
  await call('ann', 'PUT', `/watchlist/${titles.Two}`)
  await call('ben', 'PUT', `/watchlist/${titles.Two}`)
  await call('ben', 'PUT', `/blocks/${ids.pub2}`)
  await db.query(`INSERT INTO episodes (title_id, number, name, duration_ms, status) VALUES ($1, 2, 'Next', 1000, 'in_review')`, [titles.Two])
  const [review] = await db.query('INSERT INTO title_reviews (title_id) VALUES ($1) RETURNING id', [titles.Two])
  assert.equal((await call('admin', 'POST', `/admin/reviews/${review!.id}/approve`)).status, 204)
  assert.equal((await inbox('ann', 'new_episode')).length, 1)
  assert.equal((await inbox('ben', 'new_episode')).length, 0)
  await call('ben', 'DELETE', `/blocks/${ids.pub2}`)
})

test('reports are checked before they are saved', async () => {
  const bad = async (who: string, body: any) => (await call(who, 'POST', '/reports', body))
  assert.equal((await bad('ann', { reason: 'spam' })).status, 400)
  assert.equal((await bad('ann', { titleId: titles.One, publisherId: ids.pub1, reason: 'spam' })).status, 400)
  assert.equal((await bad('ann', { titleId: titles.One, reason: 'nonsense' })).status, 400)
  assert.equal((await bad('ann', { titleId: titles.One, reason: 'other', note: '  ' })).body.code, 'NOTE_REQUIRED')
  assert.equal((await bad('ann', { titleId: ids.ann, reason: 'spam' })).status, 404)
  assert.equal((await bad('ann', { publisherId: ids.ben, reason: 'spam' })).status, 404)
  assert.equal((await bad('pub1', { titleId: titles.One, reason: 'spam' })).body.code, 'OWN_WORK')
  assert.equal((await bad('pub1', { publisherId: ids.pub1, reason: 'spam' })).body.code, 'OWN_WORK')
  assert.equal((await call('ann', 'GET', '/admin/reports')).status, 403)
  assert.equal((await call('ann', 'POST', '/admin/reports/dismiss', { ids: [ids.ann] })).status, 403)
  assert.deepEqual(await reported(), [])
})

test('many reports of one title are one item and one message for admins', async () => {
  assert.equal((await call('ann', 'POST', '/reports', { titleId: titles.One, reason: 'copied', note: 'From a film.', episodeId: episodes.One })).status, 204)
  assert.equal((await call('ann', 'POST', '/reports', { titleId: titles.One, reason: 'spam' })).body.code, 'ALREADY_REPORTED')
  // An episode that belongs to another title is left out.
  assert.equal((await call('ben', 'POST', '/reports', { titleId: titles.One, reason: 'copied', episodeId: episodes.Two })).status, 204)
  assert.equal((await call('cat', 'POST', '/reports', { titleId: titles.One, reason: 'spam' })).status, 204)
  assert.equal((await inbox('admin', 'report_new')).length, 1)

  const [item, ...others] = await reported()
  assert.equal(others.length, 0)
  assert.deepEqual([item.kind, item.id, item.name, item.count, item.reasons, item.urgent, item.art.name], ['title', titles.One, 'One', 3, ['copied', 'spam'], false, 'One'])
  assert.equal((await call('admin', 'GET', '/admin/overview')).body.reports, 1)

  const { reports } = (await call('admin', 'GET', `/admin/titles/${titles.One}`)).body
  assert.equal(reports.length, 3)
  assert.deepEqual(reports.find((r: any) => r.note).episode, { id: episodes.One, season: 1, number: 1 })
  assert.equal(reports.filter((r: any) => r.episode).length, 1)
  assert.ok(!JSON.stringify(reports).includes('ann'), 'reporters are not named')
})

test('dismissing closes only what the admin has read, and answers the people behind it', async () => {
  const { reports } = (await call('admin', 'GET', `/admin/titles/${titles.One}`)).body
  const read = reports.filter((r: any) => r.reason === 'copied').map((r: any) => r.id)
  assert.equal((await call('admin', 'POST', '/admin/reports/dismiss', { ids: read })).status, 204)
  assert.equal((await call('admin', 'POST', '/admin/reports/dismiss', { ids: read })).status, 204)
  assert.equal((await reported())[0].count, 1)
  assert.match((await inbox('ann', 'report_handled'))[0].body, /One does not break our rules/)
  assert.equal((await inbox('ann', 'report_handled')).length, 1)
  assert.equal((await inbox('cat', 'report_handled')).length, 0)
  // It can be reported again, and that is a new message.
  assert.equal((await call('ann', 'POST', '/reports', { titleId: titles.One, reason: 'child_safety' })).status, 204)
  assert.equal((await inbox('admin', 'report_new')).length, 2)
  assert.equal((await inbox('admin', 'report_new'))[0].title, 'Child safety report')
})

test('child safety comes first, and taking a title down answers its reports', async () => {
  for (const who of ['ann', 'ben', 'cat']) await call(who, 'POST', '/reports', { titleId: titles.Three, reason: 'spam' })
  assert.deepEqual((await reported()).map((r: any) => [r.name, r.urgent]), [['One', true], ['Three', false]])
  assert.equal((await call('admin', 'GET', `/admin/titles/${titles.One}`)).body.reports[0].reason, 'child_safety')
  assert.equal((await call('admin', 'POST', `/admin/titles/${titles.One}/status`, { action: 'unpublish', reason: 'Checking this.' })).status, 204)
  assert.deepEqual((await reported()).map((r: any) => r.name), ['Three'])
  assert.match((await inbox('cat', 'report_handled'))[0].body, /took action on One/)
})

test('banning a publisher answers the reports about them and their titles', async () => {
  assert.equal((await call('ann', 'POST', '/reports', { publisherId: ids.pub2, reason: 'impersonation', note: 'Not the real one.' })).status, 204)
  const person = (await reported()).find((r: any) => r.kind === 'person')
  assert.deepEqual([person.id, person.name, person.art], [ids.pub2, 'pub2', null])
  assert.equal((await call('admin', 'GET', `/admin/users/${ids.pub2}`)).body.reports[0].note, 'Not the real one.')
  assert.equal((await call('admin', 'POST', `/admin/users/${ids.pub2}/ban`, { reason: 'Fake account.' })).status, 204)
  assert.deepEqual(await reported(), [])
  assert.equal((await call('admin', 'GET', '/admin/overview')).body.reports, 0)
  assert.equal((await inbox('ann', 'report_handled')).length, 4)
  // Handled reports are inbox only. Nobody needs their phone to buzz for that.
  const [push] = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'report_handled' AND push_status <> 'none'`)
  assert.equal(push!.n, 0)
})
