import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { closeMonths, monthIncome, monthShares } from '../src/earnings.ts'
import { devVerifier } from '../src/google.ts'
import { Razorpay } from '../src/razorpay.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let app: Awaited<ReturnType<typeof buildApp>>
const tokens: Record<string, string> = {}
const ids: Record<string, string> = {}
const titles: Record<string, string> = {}
const episodes: Record<string, string> = {}
let plan: string
let payments = 0

const call = async (who: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: any) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${tokens[who]}` } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
/** A payment covering a stretch of Indian time. */
async function pays(who: string, amount: number, from: string, to: string, extra: { fee?: number; refunded?: number } = {}) {
  const [s] = await db.query(`INSERT INTO subscriptions (user_id, plan_id, razorpay_id, mode) VALUES ($1, $2, $3, 'test') RETURNING id`, [ids[who], plan, `sub_${++payments}`])
  await db.query(
    `INSERT INTO payments (id, subscription_id, user_id, amount, fee, refunded, period_start, period_end, paid_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::timestamp AT TIME ZONE 'Asia/Kolkata', $8::timestamp AT TIME ZONE 'Asia/Kolkata', now())`,
    [`pay_${payments}`, s!.id, ids[who], amount, extra.fee ?? 0, extra.refunded ?? 0, from, to])
}
const watched = (who: string, title: string, day: string, paidMs: number, freeMs = 0) =>
  db.query('INSERT INTO watch_days (day, user_id, title_id, watched_ms, paid_ms) VALUES ($1, $2, $3, $4, $5)', [day, ids[who], titles[title], paidMs + freeMs, paidMs])

before(async () => {
  db = await openDb()
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos: new VideoStore(db, tmpdir()), mediaSecret: 'test', adminEmails: ['admin@test.dev'] })
  for (const who of ['admin', 'ann', 'ben', 'cat', 'pub1', 'pub2']) {
    const res = (await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${who}@test.dev` } })).json()
    tokens[who] = res.token
    ids[who] = res.user.id
  }
  await db.query(`UPDATE users SET role = 'publisher' WHERE email LIKE 'pub%'`)
  plan = (await db.query(`INSERT INTO plans (period, amount) VALUES ('monthly', 9900) RETURNING id`))[0]!.id
  for (const who of ['pub1', 'pub2']) {
    titles[who] = (await db.query(
      `INSERT INTO titles (publisher_id, kind, name, genre, language, age_rating, status) VALUES ($1, 'movie', $2, 'Drama', 'Hindi', 'U', 'live') RETURNING id`, [ids[who], `By ${who}`]))[0]!.id
    episodes[who] = (await db.query(`INSERT INTO episodes (title_id, number, name, duration_ms, status, is_free) VALUES ($1, 1, 'One', 60000, 'live', true) RETURNING id`, [titles[who]]))[0]!.id
  }
})
after(async () => {
  await app.close()
  await db.close()
})

test("each viewer's money goes to whom they watched, so playing your own videos all day gains nothing", async () => {
  await pays('ann', 10000, '2026-03-01', '2026-04-01')
  await pays('ben', 10000, '2026-03-01', '2026-04-01')
  await pays('cat', 10000, '2026-03-01', '2026-04-01')
  await watched('ann', 'pub1', '2026-03-05', 60_000)
  await watched('ann', 'pub2', '2026-03-06', 180_000)
  // Ben plays pub2 all day, every day.
  await watched('ben', 'pub2', '2026-03-10', 900_000_000)
  // Cat paid and watched nothing. That money stays with the app.
  const shares = Object.fromEntries((await monthShares(db.query, '2026-03-01', 50)).map((s) => [s.publisherId, s.amount]))
  assert.equal(shares[ids.pub1!], 1250)
  assert.equal(shares[ids.pub2!], 3750 + 5000)
  assert.equal(await monthIncome(db.query, '2026-03-01'), 30000)
})

test('fees and refunds are taken off, and a payment is spread over the days it covers', async () => {
  // 30 days: 10 in April, 20 in May, split at midnight in India.
  await pays('ann', 3300, '2026-04-21', '2026-05-21', { fee: 200, refunded: 100 })
  assert.equal(await monthIncome(db.query, '2026-04-01'), 1000)
  assert.equal(await monthIncome(db.query, '2026-05-01'), 2000)
})

test('time watched without a plan earns nothing', async () => {
  await watched('cat', 'pub1', '2026-04-22', 0, 500_000)
  assert.deepEqual(await monthShares(db.query, '2026-04-01', 50), [])
})

test('finished months are closed once and stay fixed', async () => {
  await closeMonths(db)
  const first = (await call('pub2', 'GET', '/publisher/earnings')).body.months
  assert.deepEqual(first.map((m: any) => [m.month, m.amount, m.paidAt]), [['2026-03', 8750, null]])
  await db.query('UPDATE settings SET publisher_share = 90')
  await closeMonths(db)
  assert.deepEqual((await call('pub2', 'GET', '/publisher/earnings')).body.months, first)
  await db.query('UPDATE settings SET publisher_share = 50')
  const notices = (await call('pub2', 'GET', '/notifications')).body.items
  assert.deepEqual(notices.map((i: any) => i.title), ['You earned ₹87.50'])
  const toPay = (await call('admin', 'GET', '/notifications')).body.items.filter((i: any) => i.kind === 'payouts_due')
  assert.deepEqual(toPay.map((i: any) => i.title), ['₹100 to pay publishers'])
})

test('watch time: capped by real time, split by plan, and not counted for your own videos', async () => {
  const report = (who: string, watchedMs?: number) => call(who, 'PUT', `/episodes/${episodes.pub1}/progress`, { positionMs: 1000, watchedMs })
  const total = async () => (await db.query('SELECT coalesce(sum(watched_ms), 0)::int AS w, coalesce(sum(paid_ms), 0)::int AS p FROM watch_days WHERE title_id = $1 AND day > now() - interval \'2 days\'', [titles.pub1]))[0]
  assert.equal((await report('ann')).status, 204, 'older apps do not send it')
  assert.deepEqual(await total(), { w: 0, p: 0 })
  await report('ann', 600_000)
  assert.deepEqual(await total(), { w: 10_000, p: 0 })
  await report('ann', 600_000)
  assert.ok((await total())!.w < 12_000, 'no time has passed since the last report')
  await db.query(`UPDATE sessions SET watched_at = now() - interval '1 hour'`)
  await report('pub1', 5000)
  await report('admin', 5000)
  assert.ok((await total())!.w < 12_000)
  await db.query(`UPDATE subscriptions SET status = 'active', paid_until = now() + interval '5 days' WHERE user_id = $1`, [ids.ben])
  await report('ben', 5000)
  assert.equal((await total())!.p, 5000)
})

test('payout details are checked, hidden from others, and shown to admins', async () => {
  const save = (who: string, body: object) => call(who, 'PUT', '/publisher/payout-details', body)
  assert.equal((await save('ann', { kind: 'upi', holder: 'Ann', account: 'ann@okbank' })).status, 403)
  assert.equal((await save('pub2', { kind: 'upi', holder: 'Pub Two', account: 'not a upi id' })).body.code, 'BAD_UPI')
  assert.equal((await save('pub2', { kind: 'bank', holder: 'Pub Two', account: '123456789012', ifsc: 'HDFC1234' })).body.code, 'BAD_IFSC')
  assert.equal((await save('pub2', { kind: 'bank', holder: 'Pub Two', account: '1234 5678 9012', ifsc: 'hdfc0001234' })).status, 204)
  assert.deepEqual((await call('pub2', 'GET', '/publisher/earnings')).body.payTo, { kind: 'bank', holder: 'Pub Two', account: '•••• 9012', ifsc: 'HDFC0001234' })
  assert.equal((await call('admin', 'GET', `/admin/payouts/${ids.pub2}`)).body.payTo.account, '123456789012')
  for (const url of ['/admin/money', `/admin/payouts/${ids.pub2}`]) assert.equal((await call('pub2', 'GET', url)).status, 403)
  await save('pub2', { kind: 'upi', holder: 'Pub Two', account: 'pubtwo@okbank' })
  assert.equal((await call('pub2', 'GET', '/publisher/earnings')).body.payTo.account, 'pu•••@okbank')
})

test('a payout is marked once, only for the amount the admin saw', async () => {
  const money = (await call('admin', 'GET', '/admin/money')).body
  assert.deepEqual(money.owed.map((o: any) => [o.name, o.amount, o.ready]), [['pub2', 8750, true], ['pub1', 1250, false]])
  assert.equal((await call('admin', 'GET', '/admin/overview')).body.owed, 10000)
  const pay = (amount: number) => call('admin', 'POST', `/admin/payouts/${ids.pub2}/paid`, { amount, reference: 'UTR12345' })
  assert.equal((await call('pub2', 'POST', `/admin/payouts/${ids.pub2}/paid`, { amount: 8750, reference: 'UTR12345' })).status, 403)
  assert.equal((await pay(9999)).body.code, 'AMOUNT_CHANGED')
  assert.equal((await pay(8750)).status, 204)
  assert.equal((await pay(8750)).body.code, 'AMOUNT_CHANGED')
  assert.equal((await call('pub2', 'GET', '/publisher/earnings')).body.months[0].reference, 'UTR12345')
  assert.equal((await call('pub2', 'GET', '/notifications')).body.items[0].title, '₹87.50 sent to you')
  assert.equal((await call('admin', 'GET', '/admin/overview')).body.owed, 1250)
})

test('only admins change the share', async () => {
  assert.equal((await call('pub1', 'POST', '/admin/share', { percent: 100 })).status, 403)
  assert.equal((await call('admin', 'POST', '/admin/share', { percent: 101 })).status, 400)
  assert.equal((await call('admin', 'POST', '/admin/share', { percent: 60 })).status, 204)
  assert.equal((await call('pub1', 'GET', '/publisher/earnings')).body.share, 60)
})

test('going live clears test payments, so nobody is paid from them, and never clears live ones', async () => {
  const count = async (table: string) => (await db.query(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n
  const start = (keyId: string) => new Billing({ db, razorpay: new Razorpay({ keyId, keySecret: 'x' }) }).start()
  await start('rzp_test_1')
  assert.ok((await count('payments')) > 0, 'test keys keep test payments')
  await start('rzp_live_1')
  for (const table of ['payments', 'subscriptions', 'earnings', 'closed_months']) assert.equal(await count(table), 0)
  await pays('ann', 10000, '2026-06-01', '2026-07-01')
  await db.query(`UPDATE subscriptions SET mode = 'live'`)
  await start('rzp_live_2')
  await start('rzp_test_1')
  assert.equal(await count('payments'), 1)
})
