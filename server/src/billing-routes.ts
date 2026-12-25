import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify'
import { hasPlan, rupees, type Billing, type Period } from './billing.ts'
import type { Db } from './db.ts'
import { ApiError } from './errors.ts'
import { closedPage, payPage } from './pay-page.ts'

const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const
const RETURN_TO_APP = 'minute://plan'

export async function billingRoutes(
  app: FastifyInstance,
  o: {
    db: Db
    billing: Billing
    requireUser: preHandlerAsyncHookHandler
    requireAdmin: preHandlerAsyncHookHandler
    /** Development: the payment page may also go back to a browser preview. */
    localReturns: boolean
  },
) {
  const { db, billing, requireUser, requireAdmin } = o

  app.get('/plan', { preHandler: requireUser }, async (req) => {
    if (billing.razorpay) {
      // A payment page that was opened, or a renewal that is due. We may not have been told.
      const waiting = await db.query(
        `SELECT id FROM subscriptions WHERE user_id = $1 AND coalesce(synced_at, '-infinity') < now() - interval '3 seconds'
           AND ((status = 'created' AND created_at > now() - interval '2 days') OR (status IN ('active', 'pending', 'authenticated') AND coalesce(paid_until < now(), true)))`,
        [req.user.id],
      )
      for (const s of waiting) await billing.sync(s.id).catch((err) => req.log.error(err))
    }
    const [current, plans, payments, access] = await Promise.all([
      billing.current(req.user.id),
      db.query(`SELECT id, period, amount FROM plans WHERE on_sale ORDER BY period`),
      db.query(
        `SELECT id, amount, refunded, method, paid_at AS "paidAt", period_end AS "periodEnd" FROM payments WHERE user_id = $1 ORDER BY paid_at DESC LIMIT 50`,
        [req.user.id],
      ),
      db.query(`SELECT ${hasPlan('$1')} AS yes`, [req.user.id]),
    ])
    const s = current?.subscription
    return {
      hasPlan: access[0]!.yes || req.user.role === 'admin',
      current: s ? { state: current.state, period: s.period, amount: s.amount, paidUntil: s.paid_until, manageUrl: s.manage_url } : null,
      plans: billing.razorpay ? plans : [],
      payments,
      test: billing.razorpay?.test ?? false,
    }
  })

  app.post<{ Body: { planId: string } }>(
    '/plan/subscribe',
    {
      preHandler: requireUser,
      // Per login, because many phones on a mobile network share one address.
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => req.headers.authorization ?? req.ip } },
      schema: { body: { type: 'object', required: ['planId'], properties: { planId: { type: 'string', format: 'uuid' } } } },
    },
    async (req) => ({ payPath: `/pay/${await billing.subscribe(req.user.id, req.body.planId)}` }),
  )

  app.post('/plan/cancel', { preHandler: requireUser }, async (req, reply) => {
    await billing.cancel(req.user.id)
    return reply.code(204).send()
  })

  // ---- The payment page. It opens in the phone's browser, which has no login, so its random ID is the key. ----

  function backTo(req: FastifyRequest<{ Querystring: { back?: string } }>) {
    const { back } = req.query
    const allowed = o.localReturns ? /^(minute:\/\/|exp(\+minute)?:\/\/|http:\/\/(localhost|127\.0\.0\.1):\d+\/)/ : /^minute:\/\//
    return back && allowed.test(back) ? back : RETURN_TO_APP
  }

  app.get<{ Params: { id: string }; Querystring: { back?: string } }>(
    '/pay/:id',
    { schema: { params: idParams, querystring: { type: 'object', properties: { back: { type: 'string', maxLength: 500 } } } } },
    async (req, reply) => {
      reply.type('text/html; charset=utf-8').headers({ 'cache-control': 'no-store', 'x-frame-options': 'DENY' })
      const back = backTo(req)
      const p = await billing.payable(req.params.id)
      if (!p || !billing.razorpay) return reply.code(410).send(closedPage(back))
      const { keyId, test } = billing.razorpay
      return payPage({ ...p, id: req.params.id, razorpayId: p.razorpay_id, keyId, test, fake: !!billing.fake, back })
    },
  )

  app.post<{ Params: { id: string }; Body: { paymentId: string; signature: string } }>(
    '/pay/:id/paid',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['paymentId', 'signature'],
          properties: { paymentId: { type: 'string', maxLength: 100 }, signature: { type: 'string', maxLength: 200 } },
        },
      },
    },
    async (req, reply) => {
      await billing.paid(req.params.id, req.body.paymentId, req.body.signature)
      return reply.code(204).send()
    },
  )

  if (billing.fake) {
    const { fake } = billing
    app.post<{ Params: { id: string } }>('/pay/:id/practice', { schema: { params: idParams } }, async (req) => {
      const p = await billing.payable(req.params.id)
      if (!p) throw new ApiError(410, 'PAGE_CLOSED', 'This page has closed. Go back to the app.')
      const { paymentId, signature } = fake.pay(p.razorpay_id)
      return { razorpay_payment_id: paymentId, razorpay_signature: signature }
    })
  }

  await app.register(async (hooks) => {
    // The signature covers the exact bytes, so they must not be parsed first.
    hooks.removeContentTypeParser('application/json')
    hooks.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
    hooks.post<{ Body: Buffer }>('/webhooks/razorpay', { config: { rateLimit: false } }, async (req, reply) => {
      const signature = req.headers['x-razorpay-signature']
      if (!Buffer.isBuffer(req.body) || typeof signature !== 'string') throw new ApiError(400, 'NOT_GENUINE', 'Not from Razorpay.')
      await billing.webhook(req.body, signature)
      return reply.code(204).send()
    })
  })

  app.post<{ Body: { period: Period; amount: number | null } }>(
    '/admin/plans',
    {
      preHandler: requireAdmin,
      schema: {
        body: {
          type: 'object',
          required: ['period', 'amount'],
          properties: { period: { enum: ['monthly', 'yearly'] }, amount: { type: ['integer', 'null'], minimum: 100, maximum: 1_500_000 } },
        },
      },
    },
    async (req, reply) => {
      const { period, amount } = req.body
      await db.tx(async (query) => {
        const [old] = await query('SELECT * FROM plans WHERE period = $1 AND on_sale FOR UPDATE', [period])
        if ((old?.amount ?? null) === amount) return
        await query('UPDATE plans SET on_sale = false WHERE period = $1 AND on_sale', [period])
        if (amount !== null) await query('INSERT INTO plans (period, amount) VALUES ($1, $2)', [period, amount])
        const price = (n?: number | null) => (n ? rupees(n) : 'off sale')
        await query(`INSERT INTO admin_actions (admin_id, action, detail) VALUES ($1, 'plan price', $2)`, [
          req.user.id, `${period}: ${price(old?.amount)} -> ${price(amount)}`,
        ])
      })
      return reply.code(204).send()
    },
  )
}
