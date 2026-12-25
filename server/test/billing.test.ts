import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { tmpdir } from 'node:os'
import { after, before, beforeEach, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { FakeRazorpay } from '../src/fake-razorpay.ts'
import { devVerifier } from '../src/google.ts'
import { Razorpay } from '../src/razorpay.ts'
import { VideoStore } from '../src/video.ts'

const DAY = 24 * 3600_000
let db: Db
let app: Awaited<ReturnType<typeof buildApp>>
let rzp: FakeRazorpay
let billing: Billing
let token: string
let admin: string
let viewer: string
let locked: string
let plans: Record<string, string>
let n = 0

const as = async (who: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: any) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${who}` } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: any) => as(token, method, url, payload)
// Each from its own address, because logins per address are limited.
let address = 0
const login = async (email: string) =>
  (await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${email}` }, remoteAddress: `10.0.0.${++address}` })).json()
const plan = async () => (await call('GET', '/plan')).body
const canWatch = async () => (await call('GET', `/episodes/${locked}/playback`)).status !== 402
const subscribe = (period = 'monthly') => call('POST', '/plan/subscribe', { planId: plans[period] })
const rowOf = async (payPath: string) => (await db.query('SELECT * FROM subscriptions WHERE id = $1', [payPath.replace('/pay/', '')]))[0]!
const kinds = async () => (await call('GET', '/notifications')).body.items.map((i: any) => i.kind)
const hook = (event: object, secret = 'hook-secret') => {
  // Odd spacing: the signature must be checked on the exact bytes, not on parsed and rewritten JSON.
  const raw = JSON.stringify(event, null, 3)
  return app.inject({
    method: 'POST', url: '/webhooks/razorpay', payload: raw,
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': createHmac('sha256', secret).update(raw).digest('hex') },
  })
}
const about = (id: string, event = 'subscription.charged') => ({ event, payload: { subscription: { entity: { id } } } })
/** Buys a plan through the payment page, as the viewer would. */
async function buy(period = 'monthly', start?: Date) {
  const { payPath } = (await subscribe(period)).body
  const row = await rowOf(payPath)
  const paid = rzp.pay(row.razorpay_id, start)
  const res = await app.inject({ method: 'POST', url: `${payPath}/paid`, payload: paid })
  assert.equal(res.statusCode, 204, res.body)
  return { payPath, id: row.id, razorpayId: row.razorpay_id as string, paymentId: paid.paymentId }
}

before(async () => {
  db = await openDb()
  rzp = new FakeRazorpay()
  billing = new Billing({ db, razorpay: new Razorpay(rzp), webhookSecret: 'hook-secret' })
  app = await buildApp({ db, billing, verifyGoogle: devVerifier, videos: new VideoStore(db, tmpdir()), mediaSecret: 'test', adminEmails: ['admin@test.dev'] })
  admin = (await login('admin@test.dev')).token
  const pub = (await login('pub@test.dev')).user.id
  const [t] = await db.query(
    `INSERT INTO titles (publisher_id, kind, name, genre, language, age_rating, status) VALUES ($1, 'series', 'Clip', 'Drama', 'Hindi', 'U', 'live') RETURNING id`, [pub])
  locked = (await db.query(`INSERT INTO episodes (title_id, number, name, duration_ms, status) VALUES ($1, 1, 'One', 1000, 'live') RETURNING id`, [t!.id]))[0]!.id
  await as(admin, 'POST', '/admin/plans', { period: 'monthly', amount: 9900 })
  await as(admin, 'POST', '/admin/plans', { period: 'yearly', amount: 79900 })
  plans = Object.fromEntries((await as(admin, 'GET', '/plan')).body.plans.map((p: any) => [p.period, p.id]))
})
beforeEach(async () => {
  const me = await login(`viewer${++n}@test.dev`)
  token = me.token
  viewer = me.user.id
  rzp.down = false
})
after(async () => {
  await app.close()
  await db.close()
})

test('paying opens locked episodes, and the receipt and notice are there', async () => {
  assert.equal(await canWatch(), false)
  assert.equal((await call('GET', '/me')).body.hasPlan, false)
  const { payPath } = await buy()
  assert.equal(await canWatch(), true)
  assert.equal((await call('GET', '/me')).body.hasPlan, true)
  const p = await plan()
  assert.equal(p.current.state, 'active')
  assert.equal(p.payments.length, 1)
  assert.equal(p.payments[0].amount, 9900)
  assert.deepEqual(await kinds(), ['payment_received'])
  assert.equal((await subscribe()).body.code, 'ALREADY_SUBSCRIBED')
  assert.equal((await app.inject({ url: payPath })).statusCode, 410, 'the page cannot be paid twice')
})

test('a made-up payment is refused, also with the signature of another subscription', async () => {
  const { payPath } = (await subscribe()).body
  const post = (payload: object) => app.inject({ method: 'POST', url: `${payPath}/paid`, payload })
  assert.equal((await post({ paymentId: 'pay_1', signature: 'nope' })).statusCode, 400)
  const mine = token
  token = (await login(`other${n}@test.dev`)).token
  const other = await rowOf((await subscribe()).body.payPath)
  assert.equal((await post(rzp.pay(other.razorpay_id))).statusCode, 400)
  token = mine
  assert.equal(await canWatch(), false)
  assert.equal((await plan()).current, null)
})

test('the payment page shows the price, escapes names, and only returns to the app', async () => {
  await db.query('UPDATE users SET name = $2 WHERE id = $1', [viewer, '</script><script>alert(1)</script>'])
  const { payPath } = (await subscribe()).body
  const page = async (back: string) => (await app.inject({ url: `${payPath}?back=${encodeURIComponent(back)}` })).body
  const html = await page('jhalki://plan')
  assert.match(html, /₹99 a month/)
  assert.match(html, /checkout\.razorpay\.com/)
  assert.doesNotMatch(html, /<script>alert/)
  assert.doesNotMatch(html, new RegExp(rzp.keySecret))
  for (const bad of ['https://evil.example', 'javascript:alert(1)', 'http://localhost:8081/plan']) assert.doesNotMatch(await page(bad), /evil|javascript:|localhost/)
})

test('if checkout never reports back, asking again finds the payment', async () => {
  const { payPath } = (await subscribe()).body
  rzp.pay((await rowOf(payPath)).razorpay_id)
  assert.equal(await canWatch(), false)
  assert.equal((await plan()).current.state, 'active')
  assert.equal(await canWatch(), true)
})

test('when Razorpay is down after paying, it shows confirming, then active', async () => {
  const { payPath } = (await subscribe()).body
  const paid = rzp.pay((await rowOf(payPath)).razorpay_id)
  rzp.down = true
  assert.equal((await app.inject({ method: 'POST', url: `${payPath}/paid`, payload: paid })).statusCode, 204)
  assert.equal((await plan()).current.state, 'confirming')
  assert.equal((await subscribe()).body.code, 'PAYMENTS_DOWN')
  rzp.down = false
  assert.equal((await plan()).current.state, 'active')
})

test('an active subscription whose payment is not listed yet shows confirming, and cannot be bought again', async () => {
  const { payPath } = (await subscribe()).body
  const { razorpay_id } = await rowOf(payPath)
  rzp.pay(razorpay_id)
  const invoice = rzp.invoices.pop()
  await hook(about(razorpay_id, 'subscription.activated'))
  assert.equal((await plan()).current.state, 'confirming')
  assert.equal((await subscribe()).body.code, 'CONFIRMING')
  rzp.invoices.push(invoice)
  await hook(about(razorpay_id))
  assert.equal((await plan()).current.state, 'active')
})

test('cancelling when a renewal is due stops it at once', async () => {
  const { razorpayId } = await buy('monthly', new Date(Date.now() - 32 * DAY))
  assert.equal(await canWatch(), true, 'three days to renew')
  assert.equal((await call('POST', '/plan/cancel')).status, 204)
  assert.equal(rzp.subscriptions[razorpayId].status, 'cancelled')
  assert.equal(await canWatch(), false)
})

test('pressing buy twice gives the same page, and changing the plan closes the old one', async () => {
  const [a, b] = await Promise.all([subscribe(), subscribe()])
  assert.equal(a.body.payPath, b.body.payPath)
  const c = (await subscribe('yearly')).body
  assert.notEqual(c.payPath, a.body.payPath)
  assert.equal((await app.inject({ url: a.body.payPath })).statusCode, 410)
  assert.equal(rzp.subscriptions[(await rowOf(a.body.payPath)).razorpay_id].status, 'cancelled')
})

test('webhooks need the right signature, and repeats and strangers do no harm', async () => {
  const { payPath } = (await subscribe()).body
  const { razorpay_id } = await rowOf(payPath)
  rzp.pay(razorpay_id)
  assert.equal((await hook(about(razorpay_id), 'wrong')).statusCode, 400)
  assert.equal(await canWatch(), false)
  for (let i = 0; i < 3; i++) assert.equal((await hook(about(razorpay_id))).statusCode, 204)
  assert.equal(await canWatch(), true)
  assert.equal((await plan()).payments.length, 1)
  assert.deepEqual(await kinds(), ['payment_received'])
  assert.equal((await hook(about('sub_someone_else'))).statusCode, 204)
  rzp.down = true
  assert.ok((await hook(about(razorpay_id))).statusCode >= 500, 'Razorpay should send it again later')
})

test('a renewal adds a month; a failed one keeps working for three days, then stops', async () => {
  const start = new Date(Date.now() - 32 * DAY)
  const { razorpayId, id } = await buy('monthly', start)
  const until = new Date((await plan()).current.paidUntil)
  assert.ok(until.getTime() < Date.now())
  const sub = rzp.subscriptions[razorpayId]
  sub.status = 'pending'
  await hook(about(razorpayId, 'subscription.pending'))
  assert.equal((await plan()).current.state, 'retrying')
  assert.equal(await canWatch(), true, 'still inside the three days')
  await db.query(`UPDATE payments SET period_end = now() - interval '4 days' WHERE subscription_id = $1`, [id])
  await hook(about(razorpayId, 'subscription.pending'))
  assert.equal(await canWatch(), false)
  sub.status = 'halted'
  await hook(about(razorpayId, 'subscription.halted'))
  assert.equal((await plan()).current.state, 'stopped')
  rzp.pay(razorpayId)
  await hook(about(razorpayId))
  assert.equal((await plan()).current.state, 'active')
  assert.equal(await canWatch(), true)
  assert.deepEqual(await kinds(), ['payment_received', 'plan_stopped', 'payment_failed', 'payment_received'])
})

test('a stopped plan can be bought again, and the old one can never charge', async () => {
  const { razorpayId } = await buy('monthly', new Date(Date.now() - 40 * DAY))
  rzp.subscriptions[razorpayId].status = 'halted'
  await hook(about(razorpayId, 'subscription.halted'))
  await buy()
  assert.equal(rzp.subscriptions[razorpayId].status, 'cancelled')
  assert.equal(await canWatch(), true)
})

test('cancelling keeps what was paid for, without extra days', async () => {
  assert.equal((await call('POST', '/plan/cancel')).body.code, 'NOTHING_TO_CANCEL')
  const { id, razorpayId } = await buy()
  assert.equal((await call('POST', '/plan/cancel')).status, 204)
  assert.ok(rzp.calls.includes(`POST /subscriptions/${razorpayId}/cancel`))
  assert.equal((await plan()).current.state, 'ending')
  assert.equal(await canWatch(), true)
  assert.equal((await subscribe()).body.code, 'STILL_PAID')
  await db.query(`UPDATE subscriptions SET paid_until = now() + interval '2 days' WHERE id = $1`, [id])
  await billing.tick()
  await billing.tick()
  assert.deepEqual(await kinds(), ['plan_ending', 'payment_received'])
  await db.query(`UPDATE subscriptions SET paid_until = now() - interval '1 minute', synced_at = now() WHERE id = $1`, [id])
  assert.equal(await canWatch(), false)
  assert.equal((await plan()).current, null)
  await billing.tick()
  assert.equal((await kinds())[0], 'plan_ended')
})

test('a full refund ends access and tells the viewer once', async () => {
  const { paymentId, razorpayId } = await buy()
  rzp.payments[paymentId].amount_refunded = 9900
  const refund = { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1' } }, payment: { entity: { id: paymentId } } } }
  await hook(refund)
  await hook(refund)
  assert.equal(await canWatch(), false)
  assert.deepEqual(await kinds(), ['payment_refunded', 'payment_received'])
  assert.equal(rzp.subscriptions[razorpayId].status, 'cancelled', 'it must not charge again next month')
  assert.equal((await plan()).current, null)
})

test('the hourly check notices a renewal nobody told us about', async () => {
  const { razorpayId, id } = await buy('monthly', new Date(Date.now() - 32 * DAY))
  rzp.pay(razorpayId)
  await db.query(`UPDATE subscriptions SET synced_at = now() - interval '1 hour' WHERE id = $1`, [id])
  await billing.tick()
  assert.equal((await plan()).payments.length, 2)
  assert.equal((await plan()).current.state, 'active')
})

test('a new price does not change old subscribers, and only admins set prices', async () => {
  await buy()
  assert.equal((await call('POST', '/admin/plans', { period: 'monthly', amount: 100 })).status, 403)
  assert.equal((await as(admin, 'POST', '/admin/plans', { period: 'monthly', amount: 14900 })).status, 204)
  const p = await plan()
  assert.equal(p.current.amount, 9900)
  assert.equal(p.plans.find((x: any) => x.period === 'monthly').amount, 14900)
  token = (await login(`late${n}@test.dev`)).token
  assert.equal((await subscribe()).body.code, 'PLAN_CHANGED')
  await as(admin, 'POST', '/admin/plans', { period: 'monthly', amount: null })
  assert.deepEqual((await plan()).plans.map((x: any) => x.period), ['yearly'])
})

test('a banned viewer is not charged again, even when Razorpay was down at that moment', async () => {
  const a = await buy('yearly')
  assert.equal((await as(admin, 'POST', `/admin/users/${viewer}/ban`, { reason: 'Testing' })).status, 204)
  assert.equal(rzp.subscriptions[a.razorpayId].status, 'cancelled')
  const other = await login(`viewer${n}b@test.dev`)
  token = other.token
  const b = await buy('yearly')
  rzp.down = true
  assert.equal((await as(admin, 'POST', `/admin/users/${other.user.id}/ban`, { reason: 'Testing' })).status, 204)
  assert.equal(rzp.subscriptions[b.razorpayId].status, 'active')
  rzp.down = false
  await billing.tick()
  assert.equal(rzp.subscriptions[b.razorpayId].status, 'cancelled')
})

test('without keys nothing is for sale', async () => {
  const off = new Billing({ db })
  await assert.rejects(off.subscribe(viewer, plans.yearly!), { code: 'PAYMENTS_OFF' })
  await assert.rejects(off.webhook(Buffer.from('{}'), 'x'), { code: 'PAYMENTS_OFF' })
})
