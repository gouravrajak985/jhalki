import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { Accounts } from '../src/account.ts'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { closeMonths } from '../src/earnings.ts'
import { FakeRazorpay } from '../src/fake-razorpay.ts'
import { devVerifier } from '../src/google.ts'
import { Razorpay } from '../src/razorpay.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let app: Awaited<ReturnType<typeof buildApp>>
let accounts: Accounts
let fake: FakeRazorpay
let videos: VideoStore
let dir: string
let plan: string
let logins = 0
const tokens: Record<string, string> = {}
const ids: Record<string, string> = {}
const fail = (err: unknown) => { throw err }

const login = (who: string) => app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${who}@test.dev` }, remoteAddress: `10.0.1.${++logins}` })
async function join(...names: string[]) {
  for (const who of names) {
    const res = (await login(who)).json()
    tokens[who] = res.token
    ids[who] = res.user.id
  }
}
const call = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: any) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${tokens[who]}` } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
const web = (step: 'look' | 'confirm', who: string) => app.inject({ method: 'POST', url: `/delete-account/${step}`, payload: { idToken: `dev:${who}@test.dev` }, remoteAddress: `10.0.2.${++logins}` })
const count = async (sql: string, params: unknown[] = []) => (await db.query(`SELECT count(*)::int AS n FROM ${sql}`, params))[0]!.n
const row = async (who: string) => (await db.query('SELECT * FROM users WHERE id = $1', [ids[who]]))[0]
async function buys(who: string) {
  const { payPath } = (await call(who, 'POST', '/plan/subscribe', { planId: plan })).body
  const paid = (await app.inject({ method: 'POST', url: `${payPath}/practice` })).json()
  await app.inject({ method: 'POST', url: `${payPath}/paid`, payload: { paymentId: paid.razorpay_payment_id, signature: paid.razorpay_signature } })
  assert.equal((await call(who, 'GET', '/plan')).body.current.state, 'active')
}
/** A live title with real files on disk. */
async function publishes(who: string, name: string) {
  await db.query(`UPDATE users SET role = 'publisher' WHERE id = $1`, [ids[who]])
  const poster = `${crypto.randomUUID()}.jpg`
  const key = crypto.randomUUID()
  writeFileSync(path.join(videos.posterDir, poster), 'x')
  mkdirSync(path.join(videos.publicDir, key))
  writeFileSync(path.join(videos.publicDir, key, 'master.m3u8'), 'x')
  const [t] = await db.query(
    `INSERT INTO titles (publisher_id, kind, name, synopsis, genre, language, age_rating, status, published_at, poster_url) VALUES ($1, 'movie', $2, 'My story', 'Drama', 'Hindi', 'U', 'live', now(), $3) RETURNING id`, [ids[who], name, `/posters/${poster}`])
  const [e] = await db.query(`INSERT INTO episodes (title_id, number, name, duration_ms, status, video_key) VALUES ($1, 1, $2, 60000, 'live', $3) RETURNING id`, [t!.id, name, key])
  return { title: t!.id as string, episode: e!.id as string, files: [path.join(videos.posterDir, poster), path.join(videos.publicDir, key)] }
}
const watched = (who: string, title: string, day: string, ms = 60_000) =>
  db.query(`INSERT INTO watch_days (day, user_id, title_id, watched_ms, paid_ms) VALUES (${day}, $1, $2, $3, $3)`, [ids[who], title, ms])
const TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`
/** Moves what happened this month into the past, so that its month is over. Every call uses an earlier month. */
let passed = 0
async function monthPasses() {
  const back = `interval '${++passed} months'`
  await db.query(`UPDATE payments SET period_start = period_start - ${back}, period_end = period_end - ${back} WHERE period_end > now()`)
  await db.query(`UPDATE watch_days SET day = (date_trunc('month', day) - ${back} + interval '9 days')::date WHERE day >= date_trunc('month', ${TODAY})`)
  await closeMonths(db)
}

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'account-test-'))
  db = await openDb()
  videos = new VideoStore(db, dir)
  await videos.start()
  fake = new FakeRazorpay()
  const billing = new Billing({ db, fake, razorpay: new Razorpay(fake) })
  accounts = new Accounts({ db, videos, billing })
  app = await buildApp({ db, billing, accounts, videos, verifyGoogle: devVerifier, mediaSecret: 'test', adminEmails: ['admin@test.dev'], supportEmail: 'help@jhalki.test', allowAnyOrigin: true })
  plan = (await db.query(`INSERT INTO plans (period, amount) VALUES ('monthly', 9900) RETURNING id`))[0]!.id
  await join('admin')
})
after(async () => {
  await app.close()
  await videos.stop()
  await db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('a viewer without a plan is gone at once, completely', async () => {
  await join('ann', 'studio')
  const { title, episode } = await publishes('studio', 'Kept')
  await call('ann', 'PUT', `/watchlist/${title}`)
  await db.query(`UPDATE episodes SET is_free = true WHERE id = $1`, [episode])
  await call('ann', 'PUT', `/episodes/${episode}/progress`, { positionMs: 1000, watchedMs: 5000 })
  await call('ann', 'POST', '/reports', { titleId: title, reason: 'copied', note: 'Seen before.' })
  await call('ann', 'PUT', `/blocks/${ids.studio}`)
  await call('ann', 'GET', '/publisher/application')
  await call('ann', 'POST', '/publisher/application', { platform: 'instagram', page: 'annspage', phone: '9876543210', acceptTerms: true })
  assert.equal(await count(`notifications WHERE kind = 'application_new' AND body LIKE 'ann%'`), 1)

  const summary = (await call('ann', 'GET', '/me/deletion')).body
  assert.deepEqual(summary, { name: 'ann', email: 'ann@test.dev', paidUntil: null, titles: 0, owed: 0, payable: false })
  assert.equal((await call('ann', 'DELETE', '/me')).status, 204)

  assert.equal(await row('ann'), undefined)
  assert.equal((await call('ann', 'GET', '/me')).status, 401)
  for (const table of ['sessions', 'watchlist', 'watch_progress', 'watch_days', 'publisher_applications', 'blocks']) {
    assert.equal(await count(`${table} WHERE user_id = $1`, [ids.ann]), 0, table)
  }
  assert.equal(await count(`notifications WHERE kind = 'application_new'`), 0, 'admins no longer see the name')
  // The report is still worth a look.
  const [report] = (await call('admin', 'GET', `/admin/titles/${title}`)).body.reports
  assert.equal(report.note, 'Seen before.')
  assert.equal(await count('reports WHERE reporter_id IS NOT NULL'), 0)
  assert.equal((await call('admin', 'POST', '/admin/reports/dismiss', { ids: [report.id] })).status, 204)
  // Coming back is a fresh start.
  await join('ann')
  assert.equal((await call('ann', 'GET', '/watchlist')).body.items.length, 0)
})

test('deleting ends the plan, and publishers still get their share of that month', async () => {
  await join('vera', 'maker')
  const { title } = await publishes('maker', 'Good One')
  await buys('vera')
  await watched('vera', title, TODAY)
  const before = (await call('maker', 'GET', '/publisher/earnings')).body.thisMonth.amount
  assert.ok(before > 0)
  assert.ok((await call('vera', 'GET', '/me/deletion')).body.paidUntil)

  // Razorpay is down right now. The account is deleted all the same.
  fake.down = true
  assert.equal((await call('vera', 'DELETE', '/me')).status, 204)
  const left = await row('vera')
  assert.deepEqual([left!.email, left!.name, left!.photo_url, left!.role], ['', 'Deleted account', null, 'user'])
  assert.ok(!left!.google_sub.includes('vera'))
  assert.equal(await count(`subscriptions WHERE user_id = $1 AND status = 'active'`, [ids.vera]), 1)
  fake.down = false
  await new Billing({ db, fake, razorpay: new Razorpay(fake) }).tick(fail)
  assert.equal(await count(`subscriptions WHERE user_id = $1 AND status = 'cancelled'`, [ids.vera]), 1)
  assert.equal(await count('notifications WHERE user_id = $1', [ids.vera]), 0)

  assert.equal((await call('maker', 'GET', '/publisher/earnings')).body.thisMonth.amount, before)
  assert.equal((await call('admin', 'GET', '/admin/users?q=deleted')).body.items.length, 0)
  assert.equal((await call('admin', 'GET', `/admin/users/${ids.vera}`)).status, 404)
  assert.equal((await call('admin', 'POST', `/admin/users/${ids.vera}/role`, { role: 'admin' })).status, 404)
  assert.equal((await call('admin', 'GET', '/admin/money')).body.viewers, 0)

  await monthPasses()
  assert.equal(await count('earnings WHERE publisher_id = $1', [ids.maker]), 1)
  await accounts.tick(fail)
  assert.equal(await row('vera'), undefined)
  assert.equal(await count('watch_days WHERE user_id = $1', [ids.vera]), 0)
  assert.equal(await count('payments WHERE user_id IS NULL'), 1, 'the payment stays in the books, without a name')
})

test('a publisher loses titles and files at once, and is still paid what we owe', async () => {
  await join('pia', 'will')
  const { title, episode, files } = await publishes('pia', 'Secret Diary')
  await call('will', 'PUT', `/watchlist/${title}`)
  await buys('will')
  await watched('will', title, TODAY)
  await call('pia', 'PUT', '/publisher/payout-details', { kind: 'upi', holder: 'Pia P', account: 'pia@bank' })
  const upload = videos.newUploadPath()
  writeFileSync(upload, 'x')
  await db.query(`INSERT INTO video_jobs (episode_id, source_file) VALUES ($1, $2)`, [episode, upload])
  const summary = (await call('pia', 'GET', '/me/deletion')).body
  assert.deepEqual([summary.titles, summary.payable, summary.owed > 0], [1, true, true])

  assert.equal((await call('pia', 'DELETE', '/me')).status, 204)
  for (const file of [...files, upload]) assert.ok(!existsSync(file), file)
  assert.equal((await call('will', 'GET', `/titles/${title}`)).status, 404)
  assert.equal((await call('will', 'GET', `/episodes/${episode}/playback`)).status, 404)
  assert.equal((await call('will', 'GET', '/watchlist')).body.items.length, 0)
  assert.equal((await call('admin', 'GET', '/admin/titles?q=diary')).body.items.length, 0)
  assert.equal((await call('admin', 'GET', '/admin/titles?q=deleted')).body.items.length, 0)
  assert.equal(await count(`titles WHERE name = 'Secret Diary' OR synopsis = 'My story' AND publisher_id = $1`, [ids.pia]), 0)

  await monthPasses()
  await accounts.tick(fail)
  const payout = (await call('admin', 'GET', `/admin/payouts/${ids.pia}`)).body
  assert.deepEqual([payout.owed > 0, payout.payTo.account], [true, 'pia@bank'])
  assert.ok((await call('admin', 'GET', '/admin/money')).body.owed.some((o: any) => o.id === ids.pia && o.ready))
  assert.equal((await call('admin', 'POST', `/admin/payouts/${ids.pia}/paid`, { amount: payout.owed, reference: 'UTR1234' })).status, 204)
  await accounts.tick(fail)
  assert.equal(await row('pia'), undefined)
  assert.equal(await count('payout_details WHERE user_id = $1', [ids.pia]), 0)
  assert.equal(await count(`earnings WHERE reference = 'UTR1234' AND publisher_id IS NULL`), 1)
})

test('earnings nobody can send are given up, and no longer show as owed', async () => {
  await join('quinn', 'xena')
  const { title } = await publishes('quinn', 'Unpaid')
  await buys('xena')
  await watched('xena', title, TODAY)
  await monthPasses()
  const owed = (await call('admin', 'GET', '/admin/overview')).body.owed
  const summary = (await call('quinn', 'GET', '/me/deletion')).body
  assert.deepEqual([summary.payable, summary.owed > 0], [false, true])
  assert.equal((await call('quinn', 'DELETE', '/me')).status, 204)
  assert.equal(await row('quinn'), undefined)
  assert.equal((await call('admin', 'GET', '/admin/overview')).body.owed, owed - summary.owed)
})

test('a file that cannot be removed is tried again later', async () => {
  await join('rob')
  const { files } = await publishes('rob', 'Stuck')
  const real = videos.remove
  videos.remove = async () => { throw new Error('file is in use') }
  assert.equal((await call('rob', 'DELETE', '/me')).status, 204)
  assert.ok(existsSync(files[1]!))
  assert.equal((await row('rob'))!.email, '')
  videos.remove = real
  await accounts.tick(fail)
  assert.ok(!existsSync(files[1]!))
  assert.equal(await row('rob'), undefined)
})

test('the web page deletes without the app, also for a banned account, and the ban stays', async () => {
  await join('ziad')
  const page = await app.inject('/delete-account')
  assert.equal(page.statusCode, 200)
  assert.match(page.body, /Jhalki/)
  assert.match(page.body, /help@jhalki\.test/)

  assert.equal((await web('look', 'nobody')).json().code, 'NO_ACCOUNT')
  assert.equal((await app.inject({ method: 'POST', url: '/delete-account/confirm', payload: { idToken: 'made up' } })).statusCode, 401)
  assert.equal((await web('look', 'ziad')).json().email, 'ziad@test.dev')
  assert.ok(await row('ziad'), 'looking deletes nothing')

  await call('admin', 'POST', `/admin/users/${ids.ziad}/ban`, { reason: 'Copied videos.' })
  assert.match((await login('ziad')).json().message, /Copied videos\. If this is a mistake, write to help@jhalki\.test\./)
  assert.equal((await web('confirm', 'ziad')).statusCode, 204)
  await accounts.tick(fail)
  const left = await row('ziad')
  assert.deepEqual([left!.email, left!.name, left!.google_sub], ['', 'Deleted account', 'dev:ziad@test.dev'])
  assert.equal((await login('ziad')).json().code, 'ACCOUNT_BANNED')
  assert.equal((await row('ziad'))!.email, '', 'a refused login does not bring the details back')
  assert.equal((await web('look', 'ziad')).json().code, 'NO_ACCOUNT')
})

test('the release page uses the Google button, and never the test login', async () => {
  const release = await buildApp({ db, billing: new Billing({ db }), videos: new VideoStore(db, path.join(dir, 'other')), verifyGoogle: devVerifier, mediaSecret: 'test', googleClientId: '123.apps.googleusercontent.com' })
  const { body } = await release.inject('/delete-account')
  assert.match(body, /accounts\.google\.com\/gsi\/client/)
  assert.match(body, /123\.apps\.googleusercontent\.com/)
  assert.ok(!body.includes('id="email"'))
  await release.close()
})
