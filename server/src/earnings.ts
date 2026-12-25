import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify'
import { rupees, type Billing } from './billing.ts'
import type { Db, Query } from './db.ts'
import { ApiError } from './errors.ts'
import { notify, notifyAdmins } from './notifications.ts'

const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const
const TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`
const THIS_MONTH = `date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date`
/** Months travel as "2026-12", so no time zone can shift them. */
const month = (column: string) => `to_char(${column}, 'YYYY-MM')`

/** A session's first report has nothing to compare with, so it may claim only this much. */
const FIRST_REPORT_MS = 10_000
const LONGEST_REPORT_MS = 60_000

/** Adds watch time. The phone says how long it played; more time than has really passed is not counted. */
export function addWatchTime(db: Db, w: { sessionId: string; userId: string; titleId: string; ms: number; onPlan: boolean }) {
  return db.tx(async (query) => {
    const [s] = await query(
      `SELECT (extract(epoch FROM now() - watched_at) * 1000)::float8 AS passed FROM sessions WHERE id = $1 FOR UPDATE`,
      [w.sessionId],
    )
    const ms = Math.floor(Math.min(w.ms, s?.passed ?? FIRST_REPORT_MS, LONGEST_REPORT_MS))
    await query('UPDATE sessions SET watched_at = now() WHERE id = $1', [w.sessionId])
    if (ms <= 0) return
    await query(
      `INSERT INTO watch_days (day, user_id, title_id, watched_ms, paid_ms) VALUES (${TODAY}, $1, $2, $3, $4)
       ON CONFLICT (day, user_id, title_id) DO UPDATE SET watched_ms = watch_days.watched_ms + $3, paid_ms = watch_days.paid_ms + $4`,
      [w.userId, w.titleId, ms, w.onPlan ? ms : 0],
    )
  })
}

/**
 * What each viewer paid for this month, after Razorpay's fee and refunds. A payment is spread evenly over the time
 * it covers, so a yearly plan counts a little every month. Times are compared as Indian local time.
 */
const INCOME = `income AS (
  SELECT user_id, sum(greatest(amount - fee - refunded, 0)::numeric
    * extract(epoch FROM least(ends, $1::date + interval '1 month') - greatest(starts, $1::date)) / extract(epoch FROM ends - starts)) AS net
  FROM (SELECT *, period_start AT TIME ZONE 'Asia/Kolkata' AS starts, period_end AT TIME ZONE 'Asia/Kolkata' AS ends FROM payments) p
  WHERE starts < $1::date + interval '1 month' AND ends > $1::date
  GROUP BY user_id)`

export async function monthIncome(query: Query, monthDate: string): Promise<number> {
  const [row] = await query(`WITH ${INCOME} SELECT coalesce(floor(sum(net)), 0)::float8 AS total FROM income`, [monthDate])
  return row!.total
}

/**
 * Each viewer's own money is shared among the publishers that viewer watched, by time. With one pool for everyone,
 * a publisher could buy a single plan, play their own videos all day, and take most of what others paid.
 */
export async function monthShares(query: Query, monthDate: string, share: number): Promise<{ publisherId: string; amount: number; paidMs: number }[]> {
  return query(
    `WITH ${INCOME},
     watched AS (
       SELECT w.user_id, t.publisher_id, sum(w.paid_ms) AS ms FROM watch_days w JOIN titles t ON t.id = w.title_id
       WHERE w.day >= $1::date AND w.day < $1::date + interval '1 month' AND w.paid_ms > 0
       GROUP BY w.user_id, t.publisher_id),
     parts AS (SELECT *, ms / sum(ms) OVER (PARTITION BY user_id) AS part FROM watched)
     SELECT publisher_id AS "publisherId", floor(coalesce(sum(net * part), 0) * $2::int / 100)::float8 AS amount, sum(ms)::float8 AS "paidMs"
     FROM parts LEFT JOIN income USING (user_id) GROUP BY publisher_id`,
    [monthDate, share],
  )
}

const shareNow = async (query: Query) => (await query('SELECT publisher_share FROM settings'))[0]!.publisher_share as number

/** What a publisher has earned this month until now. It changes until the month ends. */
export async function earnedSoFar(query: Query, publisherId: string) {
  const [now] = await query(`SELECT to_char(${THIS_MONTH}, 'YYYY-MM-DD') AS first`)
  const shares = await monthShares(query, now!.first, await shareNow(query))
  return shares.find((s) => s.publisherId === publisherId)?.amount ?? 0
}

/** Fixes the amounts of every finished month. Safe to run again and again. */
export async function closeMonths(db: Db) {
  const open = await db.query(
    `SELECT to_char(m, 'YYYY-MM-DD') AS first FROM generate_series(
       (SELECT date_trunc('month', min(period_start) AT TIME ZONE 'Asia/Kolkata') FROM payments), ${THIS_MONTH} - interval '1 month', interval '1 month') m
     WHERE m::date NOT IN (SELECT month FROM closed_months) ORDER BY m`,
  )
  for (const { first } of open) {
    await db.tx(async (query) => {
      const share = await shareNow(query)
      const [mine] = await query(
        'INSERT INTO closed_months (month, income, share) VALUES ($1::date, $2, $3) ON CONFLICT DO NOTHING RETURNING month',
        [first, await monthIncome(query, first), share],
      )
      if (!mine) return
      const name = new Date(`${first}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      let total = 0
      for (const s of await monthShares(query, first, share)) {
        if (s.amount < 1) continue
        await query('INSERT INTO earnings (month, publisher_id, amount, paid_ms) VALUES ($1::date, $2, $3, $4)', [first, s.publisherId, s.amount, s.paidMs])
        total += s.amount
        await notify(query, {
          userId: s.publisherId,
          eventKey: `earned:${first}`,
          kind: 'month_earned',
          title: `You earned ${rupees(s.amount)}`,
          body: `Your share for ${name} is ready. An admin will send it to you.`,
        })
      }
      if (total) {
        await notifyAdmins(query, { eventKey: `payouts:${first}`, kind: 'payouts_due', title: `${rupees(total)} to pay publishers`, body: `${name} is closed. Send each publisher their share.` })
      }
    })
  }
}

const EARNING = `${month('e.month')} AS month, e.amount::float8 AS amount, e.paid_ms::float8 AS "paidMs", e.paid_at AS "paidAt", e.reference`

export function earningsRoutes(
  app: FastifyInstance,
  o: { db: Db; billing: Billing; requireUser: preHandlerAsyncHookHandler; requireAdmin: preHandlerAsyncHookHandler },
) {
  const { db, billing, requireUser, requireAdmin } = o

  // Open to everyone signed in: somebody who stopped being a publisher may still be owed money.
  app.get('/publisher/earnings', { preHandler: requireUser }, async (req) => {
    const share = await shareNow(db.query)
    const [now] = await db.query(`SELECT ${month(THIS_MONTH)} AS month, to_char(${THIS_MONTH}, 'YYYY-MM-DD') AS first`)
    const [shares, titles, months, details] = await Promise.all([
      monthShares(db.query, now!.first, share),
      db.query(
        `SELECT t.id, t.kind, t.name, t.poster_url AS "posterUrl", t.poster_colors AS "posterColors",
           sum(w.watched_ms)::float8 AS "watchedMs", sum(w.paid_ms)::float8 AS "paidMs", count(DISTINCT w.user_id)::int AS viewers
         FROM watch_days w JOIN titles t ON t.id = w.title_id WHERE t.publisher_id = $1 AND w.day >= $2::date
         GROUP BY t.id ORDER BY sum(w.watched_ms) DESC LIMIT 50`,
        [req.user.id, now!.first],
      ),
      db.query(`SELECT ${EARNING} FROM earnings e WHERE e.publisher_id = $1 ORDER BY e.month DESC LIMIT 60`, [req.user.id]),
      db.query('SELECT kind, holder, account, ifsc FROM payout_details WHERE user_id = $1', [req.user.id]),
    ])
    const d = details[0]
    return {
      share,
      thisMonth: { month: now!.month, amount: shares.find((s) => s.publisherId === req.user.id)?.amount ?? 0 },
      titles,
      months,
      // Enough to recognise, not enough to misuse if someone else holds the phone.
      payTo: d ? { kind: d.kind, holder: d.holder, account: d.kind === 'upi' ? d.account.replace(/^(.{2}).*(?=@)/, '$1•••') : `•••• ${d.account.slice(-4)}`, ifsc: d.ifsc } : null,
    }
  })

  app.put<{ Body: { kind: 'upi' | 'bank'; holder: string; account: string; ifsc?: string } }>(
    '/publisher/payout-details',
    {
      preHandler: requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['kind', 'holder', 'account'],
          properties: {
            kind: { enum: ['upi', 'bank'] },
            holder: { type: 'string', minLength: 2, maxLength: 100 },
            account: { type: 'string', maxLength: 330 },
            ifsc: { type: 'string', maxLength: 20 },
          },
        },
      },
    },
    async (req, reply) => {
      const { kind } = req.body
      const holder = req.body.holder.trim()
      const account = req.body.account.replace(/\s/g, '')
      const ifsc = kind === 'bank' ? (req.body.ifsc ?? '').trim().toUpperCase() : null
      if (req.user.role === 'user') {
        const [owed] = await db.query('SELECT 1 AS yes FROM earnings WHERE publisher_id = $1 LIMIT 1', [req.user.id])
        if (!owed) throw new ApiError(403, 'NOT_ALLOWED', 'Only publishers can do this.')
      }
      if (holder.length < 2) throw new ApiError(400, 'BAD_NAME', 'Write the name on the account.')
      if (kind === 'upi' && !/^[a-z0-9._-]{2,256}@[a-z][a-z0-9]{1,63}$/i.test(account)) throw new ApiError(400, 'BAD_UPI', 'That does not look like a UPI ID. It should look like name@bank.')
      if (kind === 'bank' && !/^\d{9,18}$/.test(account)) throw new ApiError(400, 'BAD_ACCOUNT', 'An account number has 9 to 18 digits.')
      if (kind === 'bank' && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc!)) throw new ApiError(400, 'BAD_IFSC', 'That IFSC code is not right. It has 11 characters, like HDFC0001234.')
      await db.tx(async (query) => {
        await query(
          `INSERT INTO payout_details (user_id, kind, holder, account, ifsc) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (user_id) DO UPDATE SET kind = $2, holder = $3, account = $4, ifsc = $5, updated_at = now()`,
          [req.user.id, kind, holder, account, ifsc],
        )
        // So the owner notices if somebody else did this.
        await notify(query, {
          userId: req.user.id,
          eventKey: `payout-details:${Date.now()}`,
          kind: 'payout_details',
          title: 'Payment details changed',
          body: `Your earnings will now go to ${kind === 'upi' ? 'a UPI ID' : 'a bank account'} in the name of ${holder}.`,
        })
      })
      return reply.code(204).send()
    },
  )

  // ---- Admin ----

  app.get('/admin/money', { preHandler: requireAdmin }, async () => {
    const [first] = await db.query(`SELECT to_char(${THIS_MONTH}, 'YYYY-MM-DD') AS day, ${month(THIS_MONTH)} AS month`)
    const [income, share, counts, plans, owed] = await Promise.all([
      monthIncome(db.query, first!.day),
      shareNow(db.query),
      db.query(`SELECT count(DISTINCT user_id)::int AS viewers FROM subscriptions s JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL WHERE paid_until > now()`),
      db.query('SELECT period, amount FROM plans WHERE on_sale'),
      db.query(
        `SELECT u.id, u.name, u.email, sum(e.amount)::float8 AS amount, count(*)::int AS months,
           EXISTS (SELECT 1 FROM payout_details d WHERE d.user_id = u.id) AS ready
         FROM earnings e JOIN users u ON u.id = e.publisher_id WHERE e.paid_at IS NULL GROUP BY u.id ORDER BY min(e.month), sum(e.amount) DESC`,
      ),
    ])
    const price = (period: string) => plans.find((p) => p.period === period)?.amount ?? null
    return {
      month: first!.month,
      income,
      share,
      viewers: counts[0]!.viewers,
      prices: { monthly: price('monthly'), yearly: price('yearly') },
      owed,
      payments: billing.mode ?? 'off',
      webhooks: billing.webhooksReady,
    }
  })

  app.post<{ Body: { percent: number } }>(
    '/admin/share',
    {
      preHandler: requireAdmin,
      schema: { body: { type: 'object', required: ['percent'], properties: { percent: { type: 'integer', minimum: 0, maximum: 100 } } } },
    },
    async (req, reply) => {
      await db.tx(async (query) => {
        const old = await shareNow(query)
        if (old === req.body.percent) return
        await query('UPDATE settings SET publisher_share = $1', [req.body.percent])
        await query(`INSERT INTO admin_actions (admin_id, action, detail) VALUES ($1, 'publisher share', $2)`, [req.user.id, `${old}% -> ${req.body.percent}%`])
      })
      return reply.code(204).send()
    },
  )

  app.get<{ Params: { id: string } }>('/admin/payouts/:id', { preHandler: requireAdmin, schema: { params: idParams } }, async (req) => {
    const [publisher] = await db.query('SELECT id, name, email, photo_url AS "photoUrl", banned_at IS NOT NULL AS banned FROM users WHERE id = $1', [req.params.id])
    if (!publisher) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.')
    const months = await db.query(`SELECT ${EARNING} FROM earnings e WHERE e.publisher_id = $1 ORDER BY e.month DESC`, [publisher.id])
    const [payTo] = await db.query('SELECT kind, holder, account, ifsc, updated_at AS "updatedAt" FROM payout_details WHERE user_id = $1', [publisher.id])
    return { publisher, months, owed: months.filter((m) => !m.paidAt).reduce((sum, m) => sum + m.amount, 0), payTo: payTo ?? null }
  })

  app.post<{ Params: { id: string }; Body: { amount: number; reference: string } }>(
    '/admin/payouts/:id/paid',
    {
      preHandler: requireAdmin,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['amount', 'reference'],
          properties: { amount: { type: 'integer', minimum: 1 }, reference: { type: 'string', minLength: 4, maxLength: 60 } },
        },
      },
    },
    async (req, reply) => {
      const reference = req.body.reference.trim()
      await db.tx(async (query) => {
        const due = await query('SELECT id, amount::float8 AS amount FROM earnings WHERE publisher_id = $1 AND paid_at IS NULL FOR UPDATE', [req.params.id])
        // The admin sent what the screen showed. If more was added since, that part is not paid.
        if (!due.length || due.reduce((sum, e) => sum + e.amount, 0) !== req.body.amount) {
          throw new ApiError(409, 'AMOUNT_CHANGED', 'The amount changed since you opened this page. Check it again before you pay.')
        }
        await query('UPDATE earnings SET paid_at = now(), paid_by = $2, reference = $3 WHERE id = ANY($1::bigint[])', [due.map((e) => e.id), req.user.id, reference])
        const [log] = await query(
          `INSERT INTO admin_actions (admin_id, target_user_id, action, detail) VALUES ($1, $2, 'payout', $3) RETURNING id`,
          [req.user.id, req.params.id, `${rupees(req.body.amount)}, reference ${reference}`],
        )
        await notify(query, {
          userId: req.params.id,
          eventKey: `payout:${log!.id}`,
          kind: 'payout_paid',
          title: `${rupees(req.body.amount)} sent to you`,
          body: `Your earnings were paid. Bank reference: ${reference}.`,
        })
      })
      return reply.code(204).send()
    },
  )
}
