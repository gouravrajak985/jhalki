import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify'
import type { Db } from './db.ts'
import { ApiError } from './errors.ts'
import { notify } from './notifications.ts'
import { closeTitleReports, openReports, REPORTED_COUNT } from './reports.ts'

const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const

const TITLE = `t.id, t.kind, t.name, t.genre, t.language, t.age_rating AS "ageRating", t.poster_url AS "posterUrl",
  t.poster_colors AS "posterColors", t.status, t.status_reason AS "statusReason", t.featured, t.synopsis,
  t.published_at AS "publishedAt", json_build_object('id', p.id, 'name', p.name, 'email', p.email, 'banned', p.banned_at IS NOT NULL) AS publisher,
  (SELECT count(*)::int FROM episodes e WHERE e.title_id = t.id) AS "episodeCount"
  FROM titles t JOIN users p ON p.id = t.publisher_id AND p.deleted_at IS NULL`

const NOTICE = {
  unpublish: ['title_unpublished', 'Your title was unpublished'],
  ban: ['title_banned', 'Your title was removed'],
  restore: ['title_restored', 'Your title is live again'],
} as const
type Action = keyof typeof NOTICE

/** What admins can do to titles after they were approved. Reviews are in studio.ts. */
export function moderationRoutes(app: FastifyInstance, o: { db: Db; requireAdmin: preHandlerAsyncHookHandler }) {
  const { db, requireAdmin } = o

  app.get('/admin/overview', { preHandler: requireAdmin }, async () => {
    const [counts] = await db.query(
      `SELECT
         (SELECT count(*)::int FROM title_reviews r JOIN titles t ON t.id = r.title_id JOIN users p ON p.id = t.publisher_id
          WHERE r.status = 'pending' AND p.banned_at IS NULL) AS reviews,
         (SELECT count(*)::int FROM publisher_applications a JOIN users u ON u.id = a.user_id
          WHERE a.status = 'pending' AND u.banned_at IS NULL) AS applications,
         (SELECT count(*)::int FROM titles WHERE status = 'live') AS "liveTitles",
         ${REPORTED_COUNT} AS reports,
         (SELECT count(*)::int FROM users WHERE deleted_at IS NULL) AS users,
         (SELECT coalesce(sum(amount), 0)::float8 FROM earnings WHERE paid_at IS NULL AND publisher_id IS NOT NULL) AS owed`,
    )
    return counts
  })

  app.get<{ Querystring: { q?: string; status?: string; limit: number; offset: number } }>(
    '/admin/titles',
    {
      preHandler: requireAdmin,
      schema: {
        querystring: {
          type: 'object',
          properties: {
            q: { type: 'string', maxLength: 100 },
            status: { enum: ['live', 'unpublished', 'banned'] },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (req) => ({
      // Drafts are private until they are sent for review, so they are not listed.
      items: await db.query(
        `SELECT ${TITLE}
         WHERE t.status IN ('live', 'unpublished', 'banned') AND ($2::text IS NULL OR t.status = $2)
           AND ($1 = '' OR strpos(lower(concat_ws(' ', t.name, p.name, p.email)), lower($1)) > 0)
         ORDER BY t.published_at DESC NULLS LAST, t.id LIMIT $3 OFFSET $4`,
        [req.query.q ?? '', req.query.status ?? null, req.query.limit, req.query.offset],
      ),
    }),
  )

  app.get<{ Params: { id: string } }>('/admin/titles/:id', { preHandler: requireAdmin, schema: { params: idParams } }, async (req) => {
    const [title] = await db.query(`SELECT ${TITLE} WHERE t.id = $1`, [req.params.id])
    if (!title) throw new ApiError(404, 'TITLE_NOT_FOUND', 'Title not found.')
    return { title, reports: await openReports(db.query, title.id) }
  })

  app.post<{ Params: { id: string }; Body: { action: Action; reason?: string } }>(
    '/admin/titles/:id/status',
    {
      preHandler: requireAdmin,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['action'],
          properties: { action: { enum: ['unpublish', 'ban', 'restore'] }, reason: { type: 'string', minLength: 3, maxLength: 500 } },
        },
      },
    },
    async (req, reply) => {
      const { action, reason } = req.body
      if (action !== 'restore' && !reason) throw new ApiError(400, 'REASON_REQUIRED', 'Write a reason. The publisher will see it.')
      await db.tx(async (query) => {
        const [t] = await query('SELECT * FROM titles WHERE id = $1 FOR UPDATE', [req.params.id])
        if (!t) throw new ApiError(404, 'TITLE_NOT_FOUND', 'Title not found.')
        const allowed = { unpublish: ['live'], ban: ['live', 'unpublished'], restore: ['unpublished', 'banned'] }[action]
        if (!allowed.includes(t.status)) throw new ApiError(409, 'WRONG_STATUS', 'This title changed since you opened it. Go back and open it again.')
        await query(
          `UPDATE titles SET status = $2, status_reason = $3, featured = featured AND $2 = 'live' WHERE id = $1`,
          [t.id, { unpublish: 'unpublished', ban: 'banned', restore: 'live' }[action], action === 'restore' ? null : reason],
        )
        if (action !== 'restore') {
          // Nothing of this title should stay in the review queue.
          await query(`UPDATE title_reviews SET status = 'withdrawn', decided_at = now(), decided_by = $2 WHERE title_id = $1 AND status = 'pending'`, [t.id, req.user.id])
          await query(`UPDATE episodes SET status = 'draft' WHERE title_id = $1 AND status = 'in_review'`, [t.id])
          await closeTitleReports(query, req.user.id, t.id)
        }
        const [log] = await query(
          'INSERT INTO admin_actions (admin_id, target_user_id, action, detail) VALUES ($1, $2, $3, $4) RETURNING id',
          [req.user.id, t.publisher_id, `title ${action}`, `${t.name} (${t.id})${reason ? `: ${reason}` : ''}`],
        )
        const [kind, title] = NOTICE[action]
        await notify(query, {
          userId: t.publisher_id,
          eventKey: `title-status:${log!.id}`,
          kind,
          title,
          body: action === 'restore' ? `Viewers can watch ${t.name} again.` : `${t.name}: ${reason}`,
          data: { titleId: t.id },
        })
      })
      return reply.code(204).send()
    },
  )

  app.post<{ Params: { id: string }; Body: { featured: boolean } }>(
    '/admin/titles/:id/featured',
    {
      preHandler: requireAdmin,
      schema: { params: idParams, body: { type: 'object', required: ['featured'], properties: { featured: { type: 'boolean' } } } },
    },
    async (req, reply) => {
      const [row] = await db.query(
        `UPDATE titles SET featured = $2 WHERE id = $1 AND (status = 'live' OR NOT $2) RETURNING id`,
        [req.params.id, req.body.featured],
      )
      if (!row) throw new ApiError(409, 'NOT_LIVE', 'Only live titles can be on the Home banner.')
      return reply.code(204).send()
    },
  )
}
