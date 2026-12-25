import { randomInt } from 'node:crypto'
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify'
import type { Db, Query } from './db.ts'
import { ApiError } from './errors.ts'
import { notify, notifyAdmins } from './notifications.ts'
import { cleanPageUrl } from './pages.ts'

const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const
const reasonBody = {
  type: 'object',
  required: ['reason'],
  properties: { reason: { type: 'string', minLength: 3, maxLength: 500 } },
} as const

// No letters or digits that look alike, because people type this into their page.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const newCode = () => `JHALKI-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`

const APPLICATION = `a.id, a.platform, a.page_url AS "pageUrl", a.status, a.reason, a.created_at AS "createdAt"`

export function applicationRoutes(
  app: FastifyInstance,
  o: { db: Db; requireUser: preHandlerAsyncHookHandler; requireAdmin: preHandlerAsyncHookHandler },
) {
  const { db, requireUser, requireAdmin } = o

  app.get('/publisher/application', { preHandler: requireUser }, async (req) => {
    // The code proves ownership: only the owner can put it on the page.
    const [user] = await db.query(
      'UPDATE users SET publisher_code = coalesce(publisher_code, $2) WHERE id = $1 RETURNING publisher_code',
      [req.user.id, newCode()],
    )
    const [application] = await db.query(
      `SELECT ${APPLICATION} FROM publisher_applications a WHERE a.user_id = $1 ORDER BY a.created_at DESC LIMIT 1`,
      [req.user.id],
    )
    return { code: user!.publisher_code, application: application ?? null }
  })

  app.post<{ Body: { platform: 'instagram' | 'youtube'; page: string; phone: string; acceptTerms: true } }>(
    '/publisher/application',
    {
      preHandler: requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['platform', 'page', 'phone', 'acceptTerms'],
          properties: {
            platform: { enum: ['instagram', 'youtube'] },
            page: { type: 'string', minLength: 1, maxLength: 300 },
            phone: { type: 'string', maxLength: 30 },
            acceptTerms: { const: true },
          },
        },
      },
    },
    async (req, reply) => {
      if (req.user.role !== 'user') throw new ApiError(409, 'ALREADY_PUBLISHER', 'You can already publish.')
      const { platform } = req.body
      const pageUrl = cleanPageUrl(platform, req.body.page)
      if (!pageUrl) {
        throw new ApiError(400, 'BAD_PAGE', platform === 'instagram'
          ? 'Enter your Instagram page, such as instagram.com/yourname. A link to a post does not work.'
          : 'Enter your YouTube channel, such as youtube.com/@yourname. A link to a video does not work.')
      }
      const phone = req.body.phone.replace(/[\s()-]/g, '')
      if (!/^\+?\d{10,14}$/.test(phone)) throw new ApiError(400, 'BAD_PHONE', 'Enter a phone number with at least 10 digits.')

      const application = await db.tx(async (query) => {
        const [user] = await query('SELECT publisher_code FROM users WHERE id = $1 FOR UPDATE', [req.user.id])
        if (!user!.publisher_code) throw new ApiError(409, 'NO_CODE', 'Open the application page to get your code first.')
        const [taken] = await query(
          `SELECT 1 AS taken FROM publisher_applications WHERE lower(page_url) = lower($1) AND status = 'accepted' AND user_id <> $2`,
          [pageUrl, req.user.id],
        )
        if (taken) throw new ApiError(409, 'PAGE_TAKEN', 'This page already belongs to another publisher.')
        const [row] = await query(
          `INSERT INTO publisher_applications AS a (user_id, platform, page_url, contact_phone) VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id) WHERE status = 'pending' DO NOTHING RETURNING ${APPLICATION}`,
          [req.user.id, platform, pageUrl, phone],
        )
        if (!row) throw new ApiError(409, 'ALREADY_APPLIED', 'Your application is already being checked.')
        await query('UPDATE users SET publisher_terms_at = now() WHERE id = $1', [req.user.id])
        await notifyAdmins(query, {
          eventKey: `application:${row.id}`,
          kind: 'application_new',
          title: 'New publisher request',
          body: `${req.user.name} wants to publish.`,
          data: { applicationId: row.id },
        })
        return row
      })
      return reply.code(201).send({ application })
    },
  )

  // ---- Admin ----

  app.get('/admin/applications', { preHandler: requireAdmin }, async () => ({
    items: await db.query(
      `SELECT ${APPLICATION}, a.contact_phone AS "phone", u.publisher_code AS code, u.id AS "userId", u.name, u.email
       FROM publisher_applications a JOIN users u ON u.id = a.user_id
       WHERE a.status = 'pending' AND u.banned_at IS NULL ORDER BY a.created_at LIMIT 100`,
    ),
  }))

  async function decide(query: Query, id: string, adminId: string, status: 'accepted' | 'rejected', reason: string | null) {
    const [row] = await query(
      `UPDATE publisher_applications SET status = $2, reason = $3, decided_at = now(), decided_by = $4
       WHERE id = $1 AND status = 'pending' RETURNING user_id, page_url`,
      [id, status, reason, adminId],
    )
    if (!row) throw new ApiError(409, 'ALREADY_DECIDED', 'This request was already handled.')
    await query('INSERT INTO admin_actions (admin_id, target_user_id, action, detail) VALUES ($1, $2, $3, $4)', [
      adminId,
      row.user_id,
      `application ${status}`,
      reason ?? row.page_url,
    ])
    return row
  }

  app.post<{ Params: { id: string } }>(
    '/admin/applications/:id/accept',
    { preHandler: requireAdmin, schema: { params: idParams } },
    async (req, reply) => {
      await db.tx(async (query) => {
        const [clash] = await query(
          `SELECT 1 AS clash FROM publisher_applications a JOIN publisher_applications b
             ON lower(b.page_url) = lower(a.page_url) AND b.status = 'accepted' AND b.user_id <> a.user_id
           WHERE a.id = $1`,
          [req.params.id],
        )
        if (clash) throw new ApiError(409, 'PAGE_TAKEN', 'This page already belongs to another publisher. Reject this request.')
        // The same person applying again with the same page replaces their old record.
        await query(
          `UPDATE publisher_applications b SET status = 'rejected', reason = 'Replaced by a newer request'
           FROM publisher_applications a WHERE a.id = $1 AND b.user_id = a.user_id AND b.status = 'accepted'`,
          [req.params.id],
        )
        const row = await decide(query, req.params.id, req.user.id, 'accepted', null)
        await query(`UPDATE users SET role = 'publisher' WHERE id = $1 AND role = 'user'`, [row.user_id])
        await notify(query, {
          userId: row.user_id,
          eventKey: `application:${req.params.id}`,
          kind: 'application_accepted',
          title: 'You are now a publisher',
          body: 'Your page was verified. You can create movies and web series from your profile.',
        })
      })
      return reply.code(204).send()
    },
  )

  app.post<{ Params: { id: string }; Body: { reason: string } }>(
    '/admin/applications/:id/reject',
    { preHandler: requireAdmin, schema: { params: idParams, body: reasonBody } },
    async (req, reply) => {
      await db.tx(async (query) => {
        const row = await decide(query, req.params.id, req.user.id, 'rejected', req.body.reason)
        await notify(query, {
          userId: row.user_id,
          eventKey: `application:${req.params.id}`,
          kind: 'application_rejected',
          title: 'Publisher request not accepted',
          body: `${req.body.reason} You can apply again from your profile.`,
        })
      })
      return reply.code(204).send()
    },
  )
}
