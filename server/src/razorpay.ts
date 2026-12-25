import { createHmac, timingSafeEqual } from 'node:crypto'

// Only the fields we use. Times are Unix seconds, amounts are paise.
export interface RzpSubscription {
  id: string
  status: string
  current_end: number | null
  short_url: string | null
}
export interface RzpInvoice {
  status: string
  payment_id: string | null
  paid_at: number | null
  billing_start: number | null
  billing_end: number | null
}
export interface RzpPayment {
  id: string
  amount: number
  /** Null until the payment is captured. Includes tax. */
  fee: number | null
  amount_refunded: number
  method: string
  created_at: number
}

export type Send = (method: 'GET' | 'POST', path: string, body?: object) => Promise<{ status: number; body: any }>

export class RazorpayError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const hmac = (secret: string, data: string | Buffer) => createHmac('sha256', secret).update(data).digest('hex')
export function sameSignature(secret: string, data: string | Buffer, given: string) {
  const a = Buffer.from(hmac(secret, data))
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The few Razorpay calls this app needs. https://razorpay.com/docs/api/payments/subscriptions */
export class Razorpay {
  readonly keyId: string
  readonly #secret: string
  readonly #send: Send

  constructor(o: { keyId: string; keySecret: string; send?: Send }) {
    this.keyId = o.keyId
    this.#secret = o.keySecret
    this.#send = o.send ?? overHttps(o.keyId, o.keySecret)
  }

  /** No real money moves. */
  get test() {
    return !this.keyId.startsWith('rzp_live_')
  }

  async #call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    const res = await this.#send(method, path, body)
    if (res.status < 200 || res.status >= 300) {
      throw new RazorpayError(res.status, `Razorpay ${method} ${path}: ${res.status} ${res.body?.error?.description ?? ''}`)
    }
    return res.body
  }

  async createPlan(p: { period: 'monthly' | 'yearly'; amount: number; name: string }) {
    const plan = await this.#call<{ id: string }>('POST', '/plans', {
      period: p.period,
      interval: 1,
      item: { name: p.name, amount: p.amount, currency: 'INR' },
    })
    return plan.id
  }

  createSubscription(planId: string, period: 'monthly' | 'yearly') {
    // Razorpay needs an end. Ten years is the longest it can charge for.
    return this.#call<RzpSubscription>('POST', '/subscriptions', { plan_id: planId, total_count: period === 'monthly' ? 120 : 10 })
  }

  subscription(id: string) {
    return this.#call<RzpSubscription>('GET', `/subscriptions/${id}`)
  }

  async invoices(subscriptionId: string) {
    return (await this.#call<{ items: RzpInvoice[] }>('GET', `/invoices?subscription_id=${subscriptionId}`)).items
  }

  payment(id: string) {
    return this.#call<RzpPayment>('GET', `/payments/${id}`)
  }

  cancel(id: string, atEnd: boolean) {
    return this.#call<RzpSubscription>('POST', `/subscriptions/${id}/cancel`, { cancel_at_cycle_end: atEnd })
  }

  /** Whether Checkout's answer really came from Razorpay. */
  checkoutIsGenuine(paymentId: string, subscriptionId: string, signature: string) {
    return sameSignature(this.#secret, `${paymentId}|${subscriptionId}`, signature)
  }
}

function overHttps(keyId: string, keySecret: string): Send {
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`
  return async (method, path, body) => {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method,
      signal: AbortSignal.timeout(10_000),
      headers: { authorization, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
}
