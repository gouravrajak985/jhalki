import type { Db, Query } from './db.ts'
import { ApiError } from './errors.ts'
import type { FakeRazorpay } from './fake-razorpay.ts'
import { notify } from './notifications.ts'
import { RazorpayError, sameSignature, type Razorpay, type RzpInvoice, type RzpPayment } from './razorpay.ts'

export type Period = 'monthly' | 'yearly'

const HOUR = 3600_000
const DAY = 24 * HOUR
/** Razorpay retries a failed renewal for three days. Viewers keep watching meanwhile. */
const GRACE_DAYS = 3
/** Razorpay's statuses for a subscription that can never charge again. */
const OVER = ['cancelled', 'completed', 'expired']

/** SQL: whether this user may watch episodes that need a plan. */
export const hasPlan = (user: string) =>
  `EXISTS (SELECT 1 FROM subscriptions hp WHERE hp.user_id = ${user} AND now() < hp.paid_until +
     CASE WHEN hp.status IN ('active', 'pending') AND NOT hp.cancel_at_end THEN interval '${GRACE_DAYS} days' ELSE interval '0' END)`

export const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`
const date = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
const fromUnix = (seconds: number) => new Date(seconds * 1000)

/** What the viewer sees. */
export type PlanState =
  | 'confirming' // paid, and waiting for Razorpay to confirm it
  | 'active'
  | 'retrying' // a renewal failed and Razorpay is trying again
  | 'stopped' // renewals failed for good
  | 'ending' // cancelled, and still paid for

interface Subscription {
  id: string
  user_id: string | null
  razorpay_id: string
  status: string
  cancel_at_end: boolean
  confirming_since: Date | null
  paid_until: Date | null
  manage_url: string | null
  synced_at: Date | null
  created_at: Date
  has_payment: boolean
  period: Period
  amount: number
}
const SUBSCRIPTION = `SELECT s.*, p.period, p.amount, EXISTS (SELECT 1 FROM payments y WHERE y.subscription_id = s.id) AS has_payment
  FROM subscriptions s JOIN plans p ON p.id = s.plan_id`

export function stateOf(s: Subscription, now = Date.now()): PlanState | null {
  const paid = !!s.paid_until && s.paid_until.getTime() > now
  // Razorpay can say "active" a moment before it lists the payment.
  const begun = s.status === 'active' || s.status === 'authenticated' || (s.confirming_since && now - s.confirming_since.getTime() < HOUR)
  if (!s.has_payment && begun) return 'confirming'
  if (s.cancel_at_end || OVER.includes(s.status)) return paid ? 'ending' : null
  if (s.status === 'created') return null
  if (s.status === 'pending') return 'retrying'
  if (s.status === 'active' && s.paid_until && s.paid_until.getTime() + GRACE_DAYS * DAY > now) return 'active'
  return 'stopped'
}

/**
 * Plans and subscriptions. Razorpay always has the last word: whatever happens (a payment, a webhook, a page
 * reload), sync() asks it how things stand and copies that. So messages may be repeated, late or lost.
 */
export class Billing {
  readonly db: Db
  /** Null until there are keys. Nobody can buy then. */
  readonly razorpay: Razorpay | null
  /** Local development without keys. */
  readonly fake: FakeRazorpay | null
  readonly #webhookSecret: string | null
  readonly #busy = new Map<string, Promise<unknown>>()

  constructor(o: { db: Db; razorpay?: Razorpay | null; fake?: FakeRazorpay | null; webhookSecret?: string | null }) {
    this.db = o.db
    this.razorpay = o.razorpay ?? null
    this.fake = o.fake ?? null
    this.#webhookSecret = o.webhookSecret || null
  }

  /** practice: no Razorpay at all. test: Razorpay without real money. */
  get mode() {
    if (!this.razorpay) return null
    return this.fake ? 'practice' : this.razorpay.test ? 'test' : 'live'
  }

  /** Practice and test payments are not money. They are cleared once better keys are set, so no publisher is ever paid from them. */
  async start() {
    const pretend = this.mode === 'live' ? ['practice', 'test'] : this.mode === 'test' ? ['practice'] : []
    await this.db.tx(async (query) => {
      const old = await query('SELECT id FROM subscriptions WHERE mode = ANY($1::text[])', [pretend])
      if (!old.length) return
      const ids = old.map((s) => s.id)
      await query('DELETE FROM payments WHERE subscription_id = ANY($1::uuid[])', [ids])
      await query('DELETE FROM subscriptions WHERE id = ANY($1::uuid[])', [ids])
      const [real] = await query('SELECT 1 AS yes FROM payments LIMIT 1')
      if (real) return
      await query('DELETE FROM earnings')
      await query('DELETE FROM closed_months')
      await query('UPDATE watch_days SET paid_ms = 0')
    })
  }

  get webhooksReady() {
    return !!this.#webhookSecret
  }

  /** Runs one thing at a time per key, in order. */
  async #inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.#busy.get(key) ?? Promise.resolve()).catch(() => {}).then(work)
    this.#busy.set(key, mine)
    try {
      return await mine
    } finally {
      if (this.#busy.get(key) === mine) this.#busy.delete(key)
    }
  }

  #on() {
    if (!this.razorpay) throw new ApiError(503, 'PAYMENTS_OFF', 'Payments are not set up yet.')
    return this.razorpay
  }

  /** Asks Razorpay something for a waiting viewer. */
  async #ask<T>(call: (razorpay: Razorpay) => Promise<T>): Promise<T> {
    const razorpay = this.#on()
    try {
      return await call(razorpay)
    } catch (cause) {
      throw Object.assign(new ApiError(502, 'PAYMENTS_DOWN', 'Could not reach Razorpay. Please try again in a minute.'), { cause })
    }
  }

  async #get(id: string) {
    const [row] = await this.db.query<Subscription>(`${SUBSCRIPTION} WHERE s.id = $1`, [id])
    return row
  }

  /** The subscription that matters to this user now, if any. */
  async current(userId: string): Promise<{ subscription: Subscription; state: PlanState } | null> {
    const rows = await this.db.query<Subscription>(
      `${SUBSCRIPTION} WHERE s.user_id = $1 AND (s.status <> 'created' OR s.confirming_since IS NOT NULL)
       ORDER BY coalesce(s.paid_until > now(), false) DESC, s.created_at DESC LIMIT 5`,
      [userId],
    )
    for (const subscription of rows) {
      const state = stateOf(subscription)
      if (state) return { subscription, state }
    }
    return null
  }

  /** Copies the state of one subscription, and its payments, from Razorpay. */
  sync(id: string, recheckPayment?: string) {
    return this.#inTurn(`subscription:${id}`, async () => {
      const row = await this.#get(id)
      if (!row) return
      const known = new Set((await this.db.query('SELECT id FROM payments WHERE subscription_id = $1', [id])).map((p) => p.id))
      const [now, found] = await this.#ask(async (razorpay) => {
        const now = await razorpay.subscription(row.razorpay_id)
        const invoices = (await razorpay.invoices(row.razorpay_id)).filter((i) => i.status === 'paid' && i.payment_id)
        const found: { payment: RzpPayment; invoice?: RzpInvoice }[] = []
        for (const invoice of invoices) {
          if (!known.has(invoice.payment_id)) found.push({ invoice, payment: await razorpay.payment(invoice.payment_id!) })
        }
        if (recheckPayment && known.has(recheckPayment)) found.push({ payment: await razorpay.payment(recheckPayment) })
        return [now, found] as const
      })
      await this.db.tx(async (query) => {
        await query('SELECT 1 FROM subscriptions WHERE id = $1 FOR UPDATE', [id])
        for (const f of found) await this.#savePayment(query, row, f.payment, f.invoice, now.current_end)
        const [updated] = await query<Subscription>(
          `UPDATE subscriptions s SET status = $2, manage_url = $3, synced_at = now(),
             paid_until = (SELECT max(period_end) FROM payments p WHERE p.subscription_id = s.id AND p.refunded < p.amount)
           WHERE s.id = $1 RETURNING s.*`,
          [id, now.status, now.short_url],
        )
        await this.#tellAboutTrouble(query, row, updated!)
      })
      // Somebody who got their money back should not be charged again next month. A refund alone does not stop that.
      const [last] = await this.db.query('SELECT refunded >= amount AS refunded FROM payments WHERE subscription_id = $1 ORDER BY period_end DESC LIMIT 1', [id])
      if (last?.refunded && !OVER.includes(now.status)) await this.#end(row)
    })
  }

  async #savePayment(query: Query, s: Subscription, payment: RzpPayment, invoice: RzpInvoice | undefined, currentEnd: number | null) {
    const [old] = await query('SELECT refunded FROM payments WHERE id = $1', [payment.id])
    if (old) {
      await query('UPDATE payments SET refunded = $2, fee = $3 WHERE id = $1', [payment.id, payment.amount_refunded, payment.fee ?? 0])
    } else {
      const start = fromUnix(invoice?.billing_start ?? payment.created_at)
      let end = invoice?.billing_end ?? currentEnd
      if (!end || end * 1000 <= start.getTime()) end = Math.floor(start.getTime() / 1000) + (s.period === 'yearly' ? 365 : 30) * 24 * 3600
      await query(
        `INSERT INTO payments (id, subscription_id, user_id, amount, fee, refunded, method, period_start, period_end, paid_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [payment.id, s.id, s.user_id, payment.amount, payment.fee ?? 0, payment.amount_refunded, payment.method, start, fromUnix(end), fromUnix(invoice?.paid_at ?? payment.created_at)],
      )
      if (s.user_id) {
        await notify(query, {
          userId: s.user_id,
          eventKey: `payment:${payment.id}`,
          kind: 'payment_received',
          title: 'Payment received',
          body: `${rupees(payment.amount)}. Your plan is active until ${date.format(fromUnix(end))}.`,
        })
      }
    }
    if (s.user_id && payment.amount_refunded > (old?.refunded ?? 0)) {
      await notify(query, {
        userId: s.user_id,
        eventKey: `refund:${payment.id}:${payment.amount_refunded}`,
        kind: 'payment_refunded',
        title: 'Refund on its way',
        body: `${rupees(payment.amount_refunded)} is going back to the way you paid. Banks can take a few days.`,
      })
    }
  }

  async #tellAboutTrouble(query: Query, before: Subscription, after: Subscription) {
    if (!after.user_id || !after.paid_until || before.status === after.status) return
    const about = {
      pending: ['payment_failed', 'Payment failed', `We could not take ${rupees(before.amount)} for your plan. Razorpay will try again. Check your card or UPI app.`],
      halted: ['plan_stopped', 'Your plan has stopped', 'The payment did not go through after several tries. Choose a plan to keep watching.'],
      cancelled: !after.cancel_at_end && after.paid_until > new Date()
        ? ['plan_cancelled', 'Your plan was cancelled', `You can keep watching until ${date.format(after.paid_until)}.`]
        : undefined,
    }[after.status as string]
    if (!about) return
    const [kind, title, body] = about
    await notify(query, { userId: after.user_id, eventKey: `${after.status}:${after.id}:${after.paid_until.getTime()}`, kind: kind!, title: title!, body: body! })
  }

  /** Starts buying a plan. Returns the subscription whose payment page should be opened. */
  subscribe(userId: string, planId: string) {
    return this.#inTurn(`user:${userId}`, async () => {
      this.#on()
      const [plan] = await this.db.query('SELECT * FROM plans WHERE id = $1 AND on_sale', [planId])
      if (!plan) throw new ApiError(409, 'PLAN_CHANGED', 'The prices have changed. Look at the plans again.')

      // A page left open may have been paid without us hearing about it.
      const open = await this.db.query<Subscription & { plan_id: string }>(
        `SELECT * FROM subscriptions WHERE user_id = $1 AND status = 'created' AND created_at > now() - interval '2 days'`,
        [userId],
      )
      for (const s of open) await this.sync(s.id)

      const now = await this.current(userId)
      if (now?.state === 'active' || now?.state === 'retrying') throw new ApiError(409, 'ALREADY_SUBSCRIBED', 'You already have a plan.')
      if (now?.state === 'confirming') throw new ApiError(409, 'CONFIRMING', 'Your last payment is still being confirmed. Please wait a few minutes.')
      if (now?.state === 'ending') {
        throw new ApiError(409, 'STILL_PAID', `Your plan runs until ${date.format(now.subscription.paid_until!)}. You can choose a new one after that.`)
      }
      if (now?.state === 'stopped') await this.#end(now.subscription)

      // Only one page can be paid at a time.
      let reuse: string | null = null
      for (const s of open) {
        const fresh = await this.#get(s.id)
        if (fresh?.status !== 'created') continue
        const recent = Date.now() - fresh.created_at.getTime() < 30 * 60_000
        if (!reuse && recent && s.plan_id === plan.id) reuse = s.id
        else await this.#end(fresh)
      }
      if (reuse) return reuse

      const razorpayPlan = await this.#inTurn(`plan:${plan.id}`, async () => {
        const [p] = await this.db.query('SELECT * FROM plans WHERE id = $1', [plan.id])
        if (p!.razorpay_id && p!.razorpay_mode === this.mode) return p!.razorpay_id as string
        const id = await this.#ask((r) => r.createPlan({ period: plan.period, amount: plan.amount, name: `Minute ${plan.period}` }))
        await this.db.query('UPDATE plans SET razorpay_id = $2, razorpay_mode = $3 WHERE id = $1', [plan.id, id, this.mode])
        return id
      })
      const made = await this.#ask((r) => r.createSubscription(razorpayPlan, plan.period))
      const [row] = await this.db.query(
        'INSERT INTO subscriptions (user_id, plan_id, razorpay_id, mode, status, manage_url) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [userId, plan.id, made.id, this.mode, made.status, made.short_url],
      )
      return row!.id as string
    })
  }

  /** Ends a subscription now, so it can never charge again. */
  async #end(s: Subscription) {
    await this.#ask(async (r) => {
      try {
        await r.cancel(s.razorpay_id, false)
      } catch (err) {
        // It may be over already, without us knowing.
        const over = err instanceof RazorpayError && err.status === 400 && OVER.includes((await r.subscription(s.razorpay_id)).status)
        if (!over) throw err
      }
    })
    await this.db.query(`UPDATE subscriptions SET status = 'cancelled', cancel_at_end = true WHERE id = $1`, [s.id])
  }

  /** Banned people, and people who deleted their account, cannot cancel. It is done for them, and again hourly in case Razorpay could not be reached. */
  async endAbandoned(onError: (err: unknown) => void) {
    if (!this.razorpay) return
    const rows = await this.db.query<Subscription>(
      `${SUBSCRIPTION} LEFT JOIN users u ON u.id = s.user_id WHERE (u.id IS NULL OR u.banned_at IS NOT NULL OR u.deleted_at IS NOT NULL)
         AND (s.status IN ('authenticated', 'active', 'pending', 'halted', 'paused') OR (s.status = 'created' AND s.created_at > now() - interval '2 days'))`,
    )
    for (const s of rows) await this.#end(s).catch(onError)
  }

  /** The viewer stops paying. They keep what they paid for. */
  cancel(userId: string) {
    return this.#inTurn(`user:${userId}`, async () => {
      const now = await this.current(userId)
      if (now?.state === 'confirming') throw new ApiError(409, 'CONFIRMING', 'Your payment is still being confirmed. Please wait a few minutes.')
      if (!now || now.state === 'ending') throw new ApiError(409, 'NOTHING_TO_CANCEL', 'You have no plan to cancel.')
      const { subscription: s, state } = now
      // When a renewal is due, waiting for the end of the period would still let it be charged.
      if (state !== 'active' || s.paid_until! <= new Date()) return this.#end(s)
      await this.#ask((r) => r.cancel(s.razorpay_id, true))
      await this.db.query('UPDATE subscriptions SET cancel_at_end = true WHERE id = $1', [s.id])
    })
  }

  /** What the payment page needs, or null once it is paid, replaced or too old. */
  async payable(id: string) {
    const [row] = await this.db.query(
      `SELECT s.razorpay_id, p.period, p.amount, u.name, u.email FROM subscriptions s
       JOIN plans p ON p.id = s.plan_id JOIN users u ON u.id = s.user_id AND u.banned_at IS NULL AND u.deleted_at IS NULL
       WHERE s.id = $1 AND s.status = 'created' AND s.confirming_since IS NULL AND s.created_at > now() - interval '1 hour'`,
      [id],
    )
    return (row as { razorpay_id: string; period: Period; amount: number; name: string; email: string } | undefined) ?? null
  }

  /** Checkout says it was paid. */
  async paid(id: string, paymentId: string, signature: string) {
    const razorpay = this.#on()
    const row = await this.#get(id)
    if (!row || !razorpay.checkoutIsGenuine(paymentId, row.razorpay_id, signature)) {
      throw new ApiError(400, 'NOT_GENUINE', 'This payment could not be verified.')
    }
    await this.db.query('UPDATE subscriptions SET confirming_since = coalesce(confirming_since, now()) WHERE id = $1', [id])
    // If this fails, the app asks again while it shows "confirming".
    await this.sync(id).catch(() => {})
  }

  /** `raw` must be the exact bytes Razorpay sent. */
  async webhook(raw: Buffer, signature: string) {
    if (!this.#webhookSecret) throw new ApiError(503, 'PAYMENTS_OFF', 'Webhooks are not set up.')
    if (!sameSignature(this.#webhookSecret, raw, signature)) throw new ApiError(400, 'NOT_GENUINE', 'Wrong signature.')
    const { payload } = JSON.parse(raw.toString('utf8'))
    const paymentId: string | undefined = payload?.payment?.entity?.id
    const [row] = await this.db.query(
      `SELECT s.id FROM subscriptions s WHERE s.razorpay_id = $1 OR s.id = (SELECT subscription_id FROM payments WHERE id = $2) LIMIT 1`,
      [payload?.subscription?.entity?.id ?? null, paymentId ?? null],
    )
    // Not one of ours. Razorpay should not keep resending it.
    if (row) await this.sync(row.id, paymentId)
  }

  /** Once an hour: catches up on anything we were not told, and sends reminders. */
  async tick(onError: (err: unknown) => void = () => {}) {
    await this.endAbandoned(onError)
    if (this.razorpay) {
      const due = await this.db.query(
        `SELECT id FROM subscriptions WHERE coalesce(synced_at, created_at) < now() - interval '30 minutes'
           AND ((status IN ('active', 'pending', 'authenticated') AND coalesce(paid_until, now()) <= now())
             OR (status = 'created' AND created_at > now() - interval '2 days'))
         ORDER BY synced_at NULLS FIRST LIMIT 200`,
      )
      for (const s of due) await this.sync(s.id).catch(onError)
    }
    const soon = await this.db.query<Subscription>(
      `${SUBSCRIPTION} WHERE s.user_id IS NOT NULL AND s.paid_until BETWEEN now() - interval '10 days' AND now() + interval '3 days'`,
    )
    for (const s of soon) {
      const state = stateOf(s)
      const until = s.paid_until!
      const over = !state || (state === 'stopped' && until < new Date())
      const [covered] = over ? await this.db.query(`SELECT ${hasPlan('$1')} AS yes`, [s.user_id]) : []
      if (over && covered!.yes) continue
      const about = over
        ? s.status === 'halted' ? null : ['plan_ended', 'Your plan has ended', 'Choose a plan to keep watching.']
        : state === 'ending'
          ? ['plan_ending', 'Your plan ends soon', `You can watch until ${date.format(until)}. It will not renew.`]
          : state === 'active' && s.period === 'yearly' && until > new Date()
            ? ['plan_renewing', 'Your plan renews soon', `Your yearly plan renews on ${date.format(until)} for ${rupees(s.amount)}. You can cancel before then.`]
            : null
      if (about) {
        await notify(this.db.query, { userId: s.user_id!, eventKey: `${about[0]}:${s.id}:${until.getTime()}`, kind: about[0]!, title: about[1]!, body: about[2]! })
      }
    }
  }
}
