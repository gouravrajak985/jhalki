import { createHash, randomBytes } from 'node:crypto'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyRequest } from 'fastify'
import { Accounts, accountRoutes } from './account.ts'
import { applicationRoutes } from './applications.ts'
import { catalogRoutes } from './catalog.ts'
import { hasPlan, type Billing } from './billing.ts'
import { billingRoutes } from './billing-routes.ts'
import type { Db, Query } from './db.ts'
import { earningsRoutes } from './earnings.ts'
import { ApiError } from './errors.ts'
import type { VerifyGoogle } from './google.ts'
import { moderationRoutes } from './moderation.ts'
import { notify } from './notifications.ts'
import { closePersonReports, openReports, reportRoutes } from './reports.ts'
import { studioRoutes } from './studio.ts'
import { videoRoutes, type VideoStore } from './video.ts'

export type Role = 'user' | 'publisher' | 'admin'

interface User {
  id: string
  email: string
  name: string
  photo_url: string | null
  role: Role
  banned_at: Date | null
  ban_reason: string | null
  push_new_episodes: boolean
  created_at: Date
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User
    sessionId: string
  }
}

export interface AppOptions {
  db: Db
  verifyGoogle: VerifyGoogle
  videos: VideoStore
  billing: Billing
  /** Pass it when something else needs it too. */
  accounts?: Accounts
  /** Signs video links. Everyone with it can watch everything. */
  mediaSecret: string
  /** These Google emails always become admin on login. */
  adminEmails?: string[]
  /** Web client ID, for the Google button on the account deletion page. */
  googleClientId?: string
  /** Shown to people who are blocked, and on the account deletion page. */
  supportEmail?: string
  sessionDays?: number
  logger?: boolean
  /** Local development only: lets the browser preview of the app call this server. */
  allowAnyOrigin?: boolean
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name, photoUrl: u.photo_url, role: u.role })
const ENDED: Record<string, [string, string]> = {
  replaced: ['SESSION_REPLACED', 'Your account was signed in on another device.'],
  banned: ['ACCOUNT_BANNED', 'Your account has been blocked.'],
  logout: ['SESSION_ENDED', 'Please sign in again.'],
}

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const
const reason = { type: 'string', minLength: 3, maxLength: 500 } as const

export async function buildApp(opts: AppOptions) {
  const { db, verifyGoogle } = opts
  const adminEmails = new Set((opts.adminEmails ?? []).map((e) => e.toLowerCase()))
  const sessionDays = opts.sessionDays ?? 90
  const appeal = opts.supportEmail ? ` If this is a mistake, write to ${opts.supportEmail}.` : ''
  const app = Fastify({ logger: opts.logger ?? false })

  if (opts.allowAnyOrigin) await app.register(cors, { origin: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] })
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' })

  app.setErrorHandler((err: any, req, reply) => {
    const status = err.statusCode ?? 500
    if (status >= 500) req.log.error(err)
    if (status >= 500 && !(err instanceof ApiError)) {
      return reply.code(500).send({ code: 'SERVER_ERROR', message: 'Something went wrong. Please try again.' })
    }
    const code = err instanceof ApiError ? err.code : status === 429 ? 'TOO_MANY_REQUESTS' : 'BAD_REQUEST'
    return reply.code(status).send({ code, message: err.message })
  })

  async function requireUser(req: FastifyRequest) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (!token) throw new ApiError(401, 'NOT_SIGNED_IN', 'Please sign in.')
    const [row] = await db.query(
      `SELECT u.*, s.id AS session_id, s.ended_reason, s.ended_at, s.expires_at <= now() AS expired
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1`,
      [hash(token)],
    )
    if (!row) throw new ApiError(401, 'NOT_SIGNED_IN', 'Please sign in.')
    if (row.ended_at || row.expired) {
      const [code, message] = ENDED[row.ended_reason ?? 'logout']!
      throw new ApiError(401, code, row.ended_reason === 'banned' ? message + appeal : message)
    }
    req.user = row as User
    req.sessionId = row.session_id
  }

  async function requireAdmin(req: FastifyRequest) {
    await requireUser(req)
    if (req.user.role !== 'admin') throw new ApiError(403, 'NOT_ALLOWED', 'Only admins can do this.')
  }

  app.get('/health', async () => {
    await db.query('SELECT 1')
    return { ok: true }
  })

  app.post<{ Body: { idToken: string; deviceName?: string } }>(
    '/auth/google',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        body: {
          type: 'object',
          required: ['idToken'],
          properties: {
            idToken: { type: 'string', minLength: 1, maxLength: 8192 },
            deviceName: { type: 'string', maxLength: 100 },
          },
        },
      },
    },
    async (req) => {
      const profile = await verifyGoogle(req.body.idToken)
      if (!profile) throw new ApiError(401, 'GOOGLE_SIGN_IN_FAILED', 'Google sign-in failed. Please try again.')

      const token = randomBytes(32).toString('base64url')
      const user = await db.tx(async (query) => {
        // The upsert locks the user row, so two logins at once run one after the other.
        const [u] = await query<User>(
          `INSERT INTO users (google_sub, email, name, photo_url, role) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (google_sub) DO UPDATE SET email = $2, name = $3, photo_url = $4,
             role = CASE WHEN $5 = 'admin' THEN 'admin' ELSE users.role END
           RETURNING *`,
          [profile.sub, profile.email, profile.name, profile.photoUrl, adminEmails.has(profile.email) ? 'admin' : 'user'],
        )
        if (u!.banned_at) throw new ApiError(403, 'ACCOUNT_BANNED', `Your account has been blocked: ${u!.ban_reason}${appeal}`)

        const [old] = await query('SELECT id, push_token, expires_at > now() AS was_live FROM sessions WHERE user_id = $1 AND ended_at IS NULL', [u!.id])
        if (old) await query(`UPDATE sessions SET ended_at = now(), ended_reason = 'replaced', push_token = NULL WHERE id = $1`, [old.id])
        const [session] = await query(
          `INSERT INTO sessions (user_id, token_hash, device_name, expires_at)
           VALUES ($1, $2, $3, now() + make_interval(days => $4)) RETURNING id`,
          [u!.id, hash(token), req.body.deviceName ?? null, sessionDays],
        )
        if (old?.was_live) {
          await notify(query, {
            userId: u!.id,
            eventKey: `login:${session!.id}`,
            kind: 'login_elsewhere',
            title: 'New sign-in',
            body: `Your account was signed in on ${req.body.deviceName ?? 'another device'}. The previous device was signed out.`,
            // The phone that was signed out should know. The new one just did it.
            pushTo: old.push_token,
          })
        }
        return u!
      })
      return { token, user: publicUser(user) }
    },
  )

  app.post('/auth/logout', { preHandler: requireUser }, async (req, reply) => {
    await db.query(`UPDATE sessions SET ended_at = now(), ended_reason = 'logout', push_token = NULL WHERE id = $1 AND ended_at IS NULL`, [
      req.sessionId,
    ])
    return reply.code(204).send()
  })

  app.get('/me', { preHandler: requireUser }, async (req) => {
    const [row] = await db.query(
      `SELECT ${hasPlan('$1')} AS plan, (SELECT count(*)::int FROM notifications WHERE user_id = $1 AND read_at IS NULL) AS unread`,
      [req.user.id],
    )
    return {
      user: publicUser(req.user),
      unreadNotifications: row!.unread,
      hasPlan: row!.plan || req.user.role === 'admin',
      settings: { newEpisodes: req.user.push_new_episodes },
    }
  })

  app.get<{ Querystring: { before?: number; limit: number } }>(
    '/notifications',
    {
      preHandler: requireUser,
      schema: {
        querystring: {
          type: 'object',
          properties: {
            before: { type: 'integer', minimum: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
          },
        },
      },
    },
    async (req) => {
      const { before, limit } = req.query
      const rows = await db.query(
        `SELECT n.id::int AS id, n.kind, n.title, n.body, n.data, n.read_at IS NOT NULL AS read, n.created_at AS "createdAt",
           CASE WHEN t.id IS NOT NULL THEN json_build_object('name', t.name, 'posterUrl', t.poster_url, 'posterColors', t.poster_colors) END AS art
         FROM notifications n LEFT JOIN titles t ON t.id = (n.data->>'titleId')::uuid
         WHERE n.user_id = $1 AND ($2::bigint IS NULL OR n.id < $2) ORDER BY n.id DESC LIMIT $3`,
        [req.user.id, before ?? null, limit + 1],
      )
      const items = rows.slice(0, limit)
      return { items, nextBefore: rows.length > limit ? items.at(-1)!.id : null }
    },
  )

  app.post('/notifications/read', { preHandler: requireUser }, async (req, reply) => {
    await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id])
    return reply.code(204).send()
  })

  catalogRoutes(app, db, requireUser)
  await videoRoutes(app, { db, videos: opts.videos, secret: opts.mediaSecret, requireUser })
  applicationRoutes(app, { db, requireUser, requireAdmin })
  studioRoutes(app, { db, videos: opts.videos, requireUser, requireAdmin })

  moderationRoutes(app, { db, requireAdmin })
  await billingRoutes(app, { db, billing: opts.billing, requireUser, requireAdmin, localReturns: opts.allowAnyOrigin ?? false })
  earningsRoutes(app, { db, billing: opts.billing, requireUser, requireAdmin })
  reportRoutes(app, { db, requireUser, requireAdmin })
  accountRoutes(app, {
    db,
    accounts: opts.accounts ?? new Accounts({ db, videos: opts.videos, billing: opts.billing }),
    verifyGoogle,
    requireUser,
    googleClientId: opts.googleClientId,
    testLogin: opts.allowAnyOrigin ?? false,
    supportEmail: opts.supportEmail,
  })

  // ---- Admin: people ----

  /** Locks the target user and refuses changes that could lock the admins out. */
  async function lockTarget(query: Query, req: FastifyRequest, id: string) {
    const [target] = await query<User>('SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])
    if (!target) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.')
    if (target.id === req.user.id) throw new ApiError(409, 'CANNOT_CHANGE_SELF', 'You cannot change your own account here.')
    if (adminEmails.has(target.email)) throw new ApiError(409, 'OWNER_ACCOUNT', 'This is an owner account and cannot be changed.')
    return target
  }
  const audit = async (query: Query, adminId: string, targetId: string, action: string, detail: string | null) => {
    const [row] = await query(
      'INSERT INTO admin_actions (admin_id, target_user_id, action, detail) VALUES ($1, $2, $3, $4) RETURNING id',
      [adminId, targetId, action, detail],
    )
    return row!.id
  }

  app.get<{ Querystring: { q?: string; role?: Role; limit: number; offset: number } }>(
    '/admin/users',
    {
      preHandler: requireAdmin,
      schema: {
        querystring: {
          type: 'object',
          properties: {
            q: { type: 'string', maxLength: 100 },
            role: { enum: ['user', 'publisher', 'admin'] },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (req) => {
      const { q, role, limit, offset } = req.query
      const rows = await db.query<User>(
        `SELECT * FROM users
         WHERE deleted_at IS NULL AND ($1::text IS NULL OR strpos(lower(email), lower($1)) > 0 OR strpos(lower(name), lower($1)) > 0)
           AND ($2::text IS NULL OR role = $2)
         ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`,
        [q ?? null, role ?? null, limit, offset],
      )
      return {
        items: rows.map((u) => ({
          ...publicUser(u),
          bannedAt: u.banned_at,
          banReason: u.ban_reason,
          createdAt: u.created_at,
        })),
      }
    },
  )

  app.get<{ Params: { id: string } }>('/admin/users/:id', { preHandler: requireAdmin, schema: { params: idParams } }, async (req) => {
    const [u] = await db.query(
      `SELECT u.*, (SELECT count(*)::int FROM titles t WHERE t.publisher_id = u.id AND t.status = 'live') AS live_titles,
         (SELECT page_url FROM publisher_applications a WHERE a.user_id = u.id AND a.status = 'accepted' LIMIT 1) AS page_url,
         (SELECT max(paid_until) FROM subscriptions s WHERE s.user_id = u.id AND s.paid_until > now()) AS paid_until
       FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [req.params.id],
    )
    if (!u) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.')
    return {
      reports: await openReports(db.query, u.id),
      user: {
        ...publicUser(u as User),
        bannedAt: u.banned_at,
        banReason: u.ban_reason,
        createdAt: u.created_at,
        liveTitles: u.live_titles,
        pageUrl: u.page_url,
        paidUntil: u.paid_until,
        // Owners are set in the server's settings, and nobody can demote or ban themselves.
        locked: u.id === req.user.id || adminEmails.has(u.email),
      },
    }
  })

  app.post<{ Params: { id: string }; Body: { role: Role } }>(
    '/admin/users/:id/role',
    {
      preHandler: requireAdmin,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['role'],
          properties: { role: { enum: ['user', 'publisher', 'admin'] } },
        },
      },
    },
    async (req) => {
      const { role } = req.body
      const user = await db.tx(async (query) => {
        const target = await lockTarget(query, req, req.params.id)
        if (target.role === role) return target
        const [updated] = await query<User>('UPDATE users SET role = $2 WHERE id = $1 RETURNING *', [target.id, role])
        const actionId = await audit(query, req.user.id, target.id, 'role', `${target.role} -> ${role}`)
        await notify(query, {
          userId: target.id,
          eventKey: `role:${actionId}`,
          kind: 'role_changed',
          title: 'Your role changed',
          body: `Your account is now: ${role}.`,
          data: { role },
        })
        return updated!
      })
      return { user: publicUser(user) }
    },
  )

  app.post<{ Params: { id: string }; Body: { reason: string } }>(
    '/admin/users/:id/ban',
    {
      preHandler: requireAdmin,
      schema: { params: idParams, body: { type: 'object', required: ['reason'], properties: { reason } } },
    },
    async (req, reply) => {
      await db.tx(async (query) => {
        const target = await lockTarget(query, req, req.params.id)
        if (target.role === 'admin') throw new ApiError(409, 'TARGET_IS_ADMIN', 'Remove the admin role before banning.')
        await query('UPDATE users SET banned_at = coalesce(banned_at, now()), ban_reason = $2 WHERE id = $1', [
          target.id,
          req.body.reason,
        ])
        await query(
          `UPDATE sessions SET ended_at = now(), ended_reason = 'banned', push_token = NULL WHERE user_id = $1 AND ended_at IS NULL`,
          [target.id],
        )
        await closePersonReports(query, req.user.id, target.id)
        await audit(query, req.user.id, target.id, 'ban', req.body.reason)
      })
      await opts.billing.endAbandoned((err) => req.log.error(err))
      return reply.code(204).send()
    },
  )

  app.post<{ Params: { id: string } }>(
    '/admin/users/:id/unban',
    { preHandler: requireAdmin, schema: { params: idParams } },
    async (req, reply) => {
      await db.tx(async (query) => {
        const target = await lockTarget(query, req, req.params.id)
        if (!target.banned_at) return
        await query('UPDATE users SET banned_at = NULL, ban_reason = NULL WHERE id = $1', [target.id])
        await audit(query, req.user.id, target.id, 'unban', null)
      })
      return reply.code(204).send()
    },
  )

  return app
}
