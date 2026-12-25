import { rm } from 'node:fs/promises'
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify'
import type { Billing } from './billing.ts'
import type { Db } from './db.ts'
import { deletePage } from './delete-page.ts'
import { earnedSoFar } from './earnings.ts'
import { ApiError } from './errors.ts'
import type { VerifyGoogle } from './google.ts'
import type { VideoStore } from './video.ts'

/** SQL: this day's month has been shared out among publishers, so who watched what no longer matters. */
const SHARED_OUT = (day: string) => `date_trunc('month', ${day})::date IN (SELECT month FROM closed_months)`

export interface DeletionSummary {
  name: string
  email: string
  /** Paid time that is lost. */
  paidUntil: Date | null
  titles: number
  /** Earned and not paid out yet, in paise. This month's part is an estimate. */
  owed: number
  /** We know where to send it. */
  payable: boolean
}

/**
 * Deleting an account. Everything personal goes at once. Two things can keep an empty, nameless row for a while:
 * money that is still to be shared among publishers or paid out, and a ban, which would otherwise end with a new sign-in.
 */
export class Accounts {
  readonly db: Db
  readonly #videos: VideoStore
  readonly #billing: Billing

  constructor(o: { db: Db; videos: VideoStore; billing: Billing }) {
    this.db = o.db
    this.#videos = o.videos
    this.#billing = o.billing
  }

  async summary(userId: string): Promise<DeletionSummary> {
    const [row] = await this.db.query(
      `SELECT name, email,
         (SELECT max(paid_until) FROM subscriptions s WHERE s.user_id = u.id AND s.paid_until > now()) AS "paidUntil",
         (SELECT count(*)::int FROM titles t WHERE t.publisher_id = u.id) AS titles,
         (SELECT coalesce(sum(amount), 0)::float8 FROM earnings e WHERE e.publisher_id = u.id AND e.paid_at IS NULL) AS owed,
         EXISTS (SELECT 1 FROM payout_details d WHERE d.user_id = u.id) AS payable
       FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [userId],
    )
    if (!row) throw new ApiError(404, 'USER_NOT_FOUND', 'This account no longer exists.')
    return { ...(row as DeletionSummary), owed: row.owed + (await earnedSoFar(this.db.query, userId)) }
  }

  async delete(userId: string, onError: (err: unknown) => void) {
    await this.db.tx(async (query) => {
      const [user] = await query('SELECT banned_at FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [userId])
      if (!user) return
      // Messages in admins' inboxes name the person and their titles.
      await query(
        `DELETE FROM notifications WHERE user_id <> $1 AND (data->>'userId' = $1::text
           OR data->>'titleId' IN (SELECT id::text FROM titles WHERE publisher_id = $1)
           OR data->>'applicationId' IN (SELECT id::text FROM publisher_applications WHERE user_id = $1))`,
        [userId],
      )
      await query('DELETE FROM reports WHERE publisher_id = $1 OR title_id IN (SELECT id FROM titles WHERE publisher_id = $1)', [userId])
      // What they reported still has to be looked at, without their name.
      await query(`UPDATE reports SET reporter_id = NULL, note = CASE WHEN status = 'open' THEN note ELSE '' END WHERE reporter_id = $1`, [userId])
      await query('DELETE FROM blocks WHERE user_id = $1 OR publisher_id = $1', [userId])
      await query('DELETE FROM title_reviews WHERE title_id IN (SELECT id FROM titles WHERE publisher_id = $1)', [userId])
      for (const table of ['sessions', 'notifications', 'watchlist', 'watch_progress', 'publisher_applications']) {
        await query(`DELETE FROM ${table} WHERE user_id = $1`, [userId])
      }
      await query('UPDATE admin_actions SET detail = NULL WHERE target_user_id = $1', [userId])
      await query(
        `UPDATE titles SET name = 'Deleted title', synopsis = '', status = 'unpublished', status_reason = NULL, featured = false WHERE publisher_id = $1`,
        [userId],
      )
      // A banned person keeps their Google ID here, and nothing else, so that deleting does not lift the ban.
      await query(
        `UPDATE users SET deleted_at = now(), email = '', name = 'Deleted account', photo_url = NULL, role = 'user', publisher_code = NULL, publisher_terms_at = NULL,
           google_sub = CASE WHEN banned_at IS NULL THEN 'deleted:' || id ELSE google_sub END WHERE id = $1`,
        [userId],
      )
    })
    // Both are tried again every hour, so a problem here never undoes the deletion.
    await this.#billing.endAbandoned(onError)
    await this.#clear(userId).catch(onError)
  }

  /** Removes what is left of deleted accounts, as soon as nothing depends on it. */
  async tick(onError: (err: unknown) => void) {
    const gone = await this.db.query('SELECT id FROM users WHERE deleted_at IS NOT NULL')
    for (const { id } of gone) await this.#clear(id).catch(onError)
  }

  /** Files first: if that fails, the rows that name them are still there for the next try. */
  async #clear(userId: string) {
    const { db } = this
    const episodes = await db.query(
      `SELECT e.id, e.video_key, (SELECT array_agg(source_file) FROM video_jobs j WHERE j.episode_id = e.id AND j.status = 'queued') AS uploads
       FROM episodes e JOIN titles t ON t.id = e.title_id WHERE t.publisher_id = $1`,
      [userId],
    )
    for (const e of episodes) {
      if (e.video_key) await this.#videos.remove(e.video_key)
      for (const file of e.uploads ?? []) await rm(file, { force: true })
      await db.query('DELETE FROM episodes WHERE id = $1', [e.id])
    }
    const posters = await db.query('SELECT id, poster_url FROM titles WHERE publisher_id = $1 AND poster_url IS NOT NULL', [userId])
    for (const t of posters) {
      await this.#videos.removePoster(t.poster_url)
      await db.query('UPDATE titles SET poster_url = NULL WHERE id = $1', [t.id])
    }

    await db.tx(async (query) => {
      // As a viewer: this month's watch time still decides which publishers get their money.
      await query(`DELETE FROM watch_days WHERE user_id = $1 AND (paid_ms = 0 OR ${SHARED_OUT('day')})`, [userId])
      // As a publisher: their share of this month still has to be counted, if we can pay it.
      await query(
        `DELETE FROM titles t WHERE publisher_id = $1 AND (NOT EXISTS (SELECT 1 FROM payout_details d WHERE d.user_id = $1)
           OR NOT EXISTS (SELECT 1 FROM watch_days w WHERE w.title_id = t.id AND w.paid_ms > 0 AND NOT ${SHARED_OUT('w.day')}))`,
        [userId],
      )
      await query(
        `DELETE FROM payout_details WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM titles WHERE publisher_id = $1)
           AND NOT EXISTS (SELECT 1 FROM earnings WHERE publisher_id = $1 AND paid_at IS NULL)`,
        [userId],
      )
      await query(
        `DELETE FROM users u WHERE id = $1 AND deleted_at IS NOT NULL AND banned_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM watch_days WHERE user_id = u.id) AND NOT EXISTS (SELECT 1 FROM titles WHERE publisher_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM payout_details WHERE user_id = u.id)`,
        [userId],
      )
    })
  }
}

export function accountRoutes(
  app: FastifyInstance,
  o: {
    db: Db
    accounts: Accounts
    verifyGoogle: VerifyGoogle
    requireUser: preHandlerAsyncHookHandler
    /** For the Google button on the deletion page. */
    googleClientId?: string
    testLogin: boolean
    supportEmail?: string
  },
) {
  const { db, accounts, requireUser } = o

  // ---- Settings ----

  app.put<{ Body: { token: string | null } }>(
    '/me/push-token',
    {
      preHandler: requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['token'],
          properties: { token: { type: ['string', 'null'], maxLength: 200, pattern: '^Expo(nent)?PushToken\\[[\\w:.-]+\\]$' } },
        },
      },
    },
    async (req, reply) => {
      await db.tx(async (query) => {
        // A phone belongs to whoever signed in on it last.
        await query('UPDATE sessions SET push_token = NULL WHERE push_token = $1 AND id <> $2', [req.body.token, req.sessionId])
        await query('UPDATE sessions SET push_token = $1 WHERE id = $2 AND ended_at IS NULL', [req.body.token, req.sessionId])
      })
      return reply.code(204).send()
    },
  )

  app.patch<{ Body: { newEpisodes: boolean } }>(
    '/me/settings',
    { preHandler: requireUser, schema: { body: { type: 'object', required: ['newEpisodes'], properties: { newEpisodes: { type: 'boolean' } } } } },
    async (req, reply) => {
      await db.query('UPDATE users SET push_new_episodes = $2 WHERE id = $1', [req.user.id, req.body.newEpisodes])
      return reply.code(204).send()
    },
  )

  // ---- Deleting, in the app ----

  app.get('/me/deletion', { preHandler: requireUser }, (req) => accounts.summary(req.user.id))

  app.delete('/me', { preHandler: requireUser }, async (req, reply) => {
    await accounts.delete(req.user.id, (err) => req.log.error(err))
    return reply.code(204).send()
  })

  // ---- Deleting, on the web. Google Play asks for a way without the app. It also works for banned accounts. ----

  app.get('/delete-account', async (_req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .headers({ 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin' })
      .send(deletePage({ googleClientId: o.googleClientId, testLogin: o.testLogin, supportEmail: o.supportEmail })),
  )

  const withGoogle = {
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['idToken'], properties: { idToken: { type: 'string', minLength: 1, maxLength: 8192 } } } },
  }
  async function owner(idToken: string) {
    const profile = await o.verifyGoogle(idToken)
    if (!profile) throw new ApiError(401, 'GOOGLE_SIGN_IN_FAILED', 'Google sign-in failed. Please try again.')
    const [user] = await db.query('SELECT id FROM users WHERE google_sub = $1 AND deleted_at IS NULL', [profile.sub])
    if (!user) throw new ApiError(404, 'NO_ACCOUNT', `There is no Jhalki account for ${profile.email}. It may be deleted already.`)
    return user.id as string
  }
  app.post<{ Body: { idToken: string } }>('/delete-account/look', withGoogle, async (req) => accounts.summary(await owner(req.body.idToken)))
  app.post<{ Body: { idToken: string } }>('/delete-account/confirm', withGoogle, async (req, reply) => {
    await accounts.delete(await owner(req.body.idToken), (err) => req.log.error(err))
    return reply.code(204).send()
  })
}
