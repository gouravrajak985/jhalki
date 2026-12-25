import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Send } from './razorpay.ts'

const SECRET = 'fake-secret'
const id = (kind: string) => `${kind}_${randomBytes(7).toString('hex')}`
const seconds = (date: Date) => Math.floor(date.getTime() / 1000)

/**
 * Stands in for Razorpay in tests, and in local development until there are keys. It answers in the shapes
 * Razorpay documents. No money is involved.
 */
export class FakeRazorpay {
  readonly keyId = 'rzp_test_fake'
  readonly keySecret = SECRET
  plans: Record<string, any> = {}
  subscriptions: Record<string, any> = {}
  payments: Record<string, any> = {}
  invoices: any[] = []
  readonly calls: string[] = []
  /** Makes every call fail, as when Razorpay is down. */
  down = false
  readonly #file: string | undefined

  /** With a file, it remembers subscriptions when the server restarts. */
  constructor(file?: string) {
    this.#file = file
    if (file && existsSync(file)) Object.assign(this, JSON.parse(readFileSync(file, 'utf8')))
  }
  #save() {
    const { plans, subscriptions, payments, invoices } = this
    if (this.#file) writeFileSync(this.#file, JSON.stringify({ plans, subscriptions, payments, invoices }))
  }

  readonly send: Send = async (method, path, body: any) => {
    this.calls.push(`${method} ${path}`)
    if (this.down) return { status: 502, body: null }
    const [, kind, key, action] = path.split(/[/?]/)
    const ok = (value: unknown) => ({ status: 200, body: structuredClone(value) })
    const missing = { status: 400, body: { error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } } }

    if (method === 'POST' && kind === 'plans') {
      const plan = { id: id('plan'), entity: 'plan', ...body }
      this.plans[plan.id] = plan
      this.#save()
      return ok(plan)
    }
    if (method === 'POST' && kind === 'subscriptions' && !key) {
      if (!this.plans[body.plan_id]) return missing
      const sub = {
        id: id('sub'), entity: 'subscription', plan_id: body.plan_id, status: 'created', current_start: null, current_end: null,
        ended_at: null, total_count: body.total_count, paid_count: 0, short_url: null as string | null,
      }
      this.subscriptions[sub.id] = sub
      this.#save()
      return ok(sub)
    }
    if (kind === 'subscriptions') {
      const sub = this.subscriptions[key!]
      if (!sub) return missing
      if (action === 'cancel') {
        if (['cancelled', 'completed', 'expired'].includes(sub.status)) {
          return { status: 400, body: { error: { code: 'BAD_REQUEST_ERROR', description: `Subscription is not cancellable in ${sub.status} status.` } } }
        }
        if (!body.cancel_at_cycle_end) Object.assign(sub, { status: 'cancelled', ended_at: seconds(new Date()) })
        this.#save()
      }
      return ok(sub)
    }
    if (kind === 'invoices') {
      const items = this.invoices.filter((i) => i.subscription_id === key!.replace('subscription_id=', '')).reverse()
      return ok({ entity: 'collection', count: items.length, items })
    }
    if (kind === 'payments' && this.payments[key!]) return ok(this.payments[key!])
    return missing
  }

  /** The viewer pays, or a renewal goes through. Returns what Checkout gives to the page. */
  pay(subscriptionId: string, start = new Date()) {
    const sub = this.subscriptions[subscriptionId]
    const plan = this.plans[sub.plan_id]
    const end = new Date(start)
    if (plan.period === 'yearly') end.setFullYear(end.getFullYear() + 1)
    else end.setMonth(end.getMonth() + 1)
    const payment = {
      id: id('pay'), entity: 'payment', amount: plan.item.amount, currency: 'INR', status: 'captured', method: 'upi',
      amount_refunded: 0, fee: Math.round(plan.item.amount * 0.0236), created_at: seconds(start),
    }
    this.payments[payment.id] = payment
    this.invoices.push({
      id: id('inv'), entity: 'invoice', subscription_id: sub.id, payment_id: payment.id, status: 'paid', paid_at: seconds(start),
      billing_start: seconds(start), billing_end: seconds(end),
    })
    Object.assign(sub, { status: 'active', current_start: seconds(start), current_end: seconds(end), paid_count: sub.paid_count + 1 })
    this.#save()
    return { paymentId: payment.id, signature: createHmac('sha256', SECRET).update(`${payment.id}|${sub.id}`).digest('hex') }
  }
}
