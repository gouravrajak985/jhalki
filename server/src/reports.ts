import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify'
import type { Db, Query } from './db.ts'
import { ApiError } from './errors.ts'
import { notify, notifyAdmins } from './notifications.ts'

const uuid = { type: 'string', format: 'uuid' } as const
const idParams = { type: 'object', required: ['id'], properties: { id: uuid } } as const

export const REASONS = ['child_safety', 'sexual', 'violence', 'hate', 'copied', 'age_rating', 'impersonation', 'spam', 'other'] as const
type Reason = (typeof REASONS)[number]

/** SQL: the title's publisher is not blocked by this user. Needs a titles row named t. */
export const notBlocked = (user: string) => `NOT EXISTS (SELECT 1 FROM blocks bl WHERE bl.user_id = ${user} AND bl.publisher_id = t.publisher_id)`

/** SQL: how many titles and people have reports nobody has looked at. */
export const REPORTED_COUNT = `(SELECT count(DISTINCT coalesce(title_id, publisher_id))::int FROM reports WHERE status = 'open')`

/** Reports about one title or person, for the admin who is looking at it. Reporters are not named. */
export const openReports = (query: Query, target: string) =>
  query(
    `SELECT r.id, r.reason, r.note, r.created_at AS "createdAt",
       CASE WHEN e.id IS NOT NULL THEN json_build_object('id', e.id, 'season', e.season, 'number', e.number) END AS episode
     FROM reports r LEFT JOIN episodes e ON e.id = r.episode_id
     WHERE r.status = 'open' AND coalesce(r.title_id, r.publisher_id) = $1
     ORDER BY r.reason = 'child_safety' DESC, r.created_at DESC LIMIT 100`,
    [target],
  )

/** Answers everyone behind these reports. */
async function close(query: Query, adminId: string, status: 'acted' | 'dismissed', where: string, params: unknown[]) {
  const closed = await query(
    `UPDATE reports r SET status = $1, decided_at = now(), decided_by = $2 WHERE r.status = 'open' AND ${where}
     RETURNING r.id, r.reporter_id, r.title_id, coalesce((SELECT name FROM titles WHERE id = r.title_id), (SELECT name FROM users WHERE id = r.publisher_id)) AS name`,
    [status, adminId, ...params],
  )
  for (const r of closed) {
    if (!r.reporter_id) continue
    await notify(query, {
      userId: r.reporter_id,
      eventKey: `report:${r.id}`,
      kind: 'report_handled',
      title: 'We checked your report',
      body: status === 'acted'
        ? `Thank you. We took action on ${r.name}.`
        : `${r.name} does not break our rules. You can still block ${r.title_id ? 'its publisher' : 'them'}, and you will not see their titles.`,
    })
  }
  return closed.length
}

/** Call when an admin takes a title down, or bans a person: every report about it is answered by that. */
export const closeTitleReports = (query: Query, adminId: string, titleId: string) => close(query, adminId, 'acted', 'r.title_id = $3', [titleId])
export const closePersonReports = (query: Query, adminId: string, userId: string) =>
  close(query, adminId, 'acted', '(r.publisher_id = $3 OR r.title_id IN (SELECT id FROM titles WHERE publisher_id = $3))', [userId])

export function reportRoutes(
  app: FastifyInstance,
  o: { db: Db; requireUser: preHandlerAsyncHookHandler; requireAdmin: preHandlerAsyncHookHandler },
) {
  const { db, requireUser, requireAdmin } = o
  const perLogin = (max: number) => ({ rateLimit: { max, timeWindow: '1 hour', keyGenerator: (req: FastifyRequest) => req.headers.authorization ?? req.ip } })

  // ---- Publishers, as viewers see them ----

  app.get<{ Params: { id: string } }>('/publishers/:id', { preHandler: requireUser, schema: { params: idParams } }, async (req) => {
    const [publisher] = await db.query(
      `SELECT p.id, p.name, EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = $2 AND b.publisher_id = p.id) AS blocked
       FROM users p WHERE p.id = $1 AND p.banned_at IS NULL AND p.deleted_at IS NULL`,
      [req.params.id, req.user.id],
    )
    const titles = await db.query(
      `SELECT id, kind, name, genre, language, age_rating AS "ageRating", poster_url AS "posterUrl", poster_colors AS "posterColors"
       FROM titles WHERE publisher_id = $1 AND status = 'live' ORDER BY published_at DESC LIMIT 100`,
      [req.params.id],
    )
    // Only people who publish have a page.
    if (!publisher || (!titles.length && !publisher.blocked)) throw new ApiError(404, 'PUBLISHER_NOT_FOUND', 'This publisher is not available.')
    return { publisher: { id: publisher.id, name: publisher.name }, blocked: publisher.blocked, isMe: publisher.id === req.user.id, titles: publisher.blocked ? [] : titles }
  })

  app.get('/blocks', { preHandler: requireUser }, async (req) => ({
    items: await db.query(
      `SELECT p.id, p.name FROM blocks b JOIN users p ON p.id = b.publisher_id WHERE b.user_id = $1 ORDER BY b.created_at DESC`,
      [req.user.id],
    ),
  }))

  app.put<{ Params: { id: string } }>('/blocks/:id', { preHandler: requireUser, schema: { params: idParams } }, async (req, reply) => {
    if (req.params.id === req.user.id) throw new ApiError(409, 'CANNOT_BLOCK_SELF', 'You cannot block yourself.')
    const [found] = await db.query('SELECT 1 AS yes FROM users WHERE id = $1 AND deleted_at IS NULL', [req.params.id])
    if (!found) throw new ApiError(404, 'PUBLISHER_NOT_FOUND', 'This publisher is not available.')
    await db.query('INSERT INTO blocks (user_id, publisher_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, req.params.id])
    return reply.code(204).send()
  })

  app.delete<{ Params: { id: string } }>('/blocks/:id', { preHandler: requireUser, schema: { params: idParams } }, async (req, reply) => {
    await db.query('DELETE FROM blocks WHERE user_id = $1 AND publisher_id = $2', [req.user.id, req.params.id])
    return reply.code(204).send()
  })

  // ---- Reporting ----

  app.post<{ Body: { titleId?: string; publisherId?: string; episodeId?: string; reason: Reason; note?: string } }>(
    '/reports',
    {
      preHandler: requireUser,
      config: perLogin(20),
      schema: {
        body: {
          type: 'object',
          required: ['reason'],
          oneOf: [{ required: ['titleId'] }, { required: ['publisherId'] }],
          properties: { titleId: uuid, publisherId: uuid, episodeId: uuid, reason: { enum: REASONS }, note: { type: 'string', maxLength: 500 } },
        },
      },
    },
    async (req, reply) => {
      const { titleId, publisherId, episodeId, reason } = req.body
      const note = (req.body.note ?? '').trim()
      if (reason === 'other' && note.length < 5) throw new ApiError(400, 'NOTE_REQUIRED', 'Tell us what is wrong.')
      await db.tx(async (query) => {
        const [target] = titleId
          ? await query(`SELECT name, publisher_id AS owner FROM titles WHERE id = $1 AND status = 'live'`, [titleId])
          : await query(`SELECT name, id AS owner FROM users WHERE id = $1 AND banned_at IS NULL AND deleted_at IS NULL AND role <> 'user'`, [publisherId])
        if (!target) throw new ApiError(404, 'NOT_FOUND', 'This is no longer available.')
        if (target.owner === req.user.id) throw new ApiError(409, 'OWN_WORK', titleId ? 'This is your own title.' : 'You cannot report yourself.')
        const [report] = await query(
          // An episode of another title is ignored.
          `INSERT INTO reports (reporter_id, title_id, publisher_id, episode_id, reason, note)
           VALUES ($1, $2, $3, (SELECT id FROM episodes WHERE id = $4 AND title_id = $2), $5, $6)
           ON CONFLICT (reporter_id, coalesce(title_id, publisher_id)) WHERE status = 'open' DO NOTHING RETURNING id`,
          [req.user.id, titleId ?? null, publisherId ?? null, episodeId ?? null, reason, note],
        )
        if (!report) throw new ApiError(409, 'ALREADY_REPORTED', 'You already reported this. We are looking at it.')
        // One message per title or person until an admin has looked, however many people report it.
        const [first] = await query(
          `SELECT id FROM reports WHERE status = 'open' AND coalesce(title_id, publisher_id) = $1 ORDER BY created_at, id LIMIT 1`,
          [titleId ?? publisherId],
        )
        await notifyAdmins(query, {
          eventKey: `report:${first!.id}${reason === 'child_safety' ? ':child' : ''}`,
          kind: 'report_new',
          title: reason === 'child_safety' ? 'Child safety report' : 'New report',
          body: `${target.name} was reported${reason === 'child_safety' ? '. Look at this first' : ''}.`,
          data: titleId ? { titleId } : { userId: publisherId },
        })
      })
      return reply.code(204).send()
    },
  )

  // ---- Admin ----

  app.get('/admin/reports', { preHandler: requireAdmin }, async () => ({
    items: await db.query(
      `SELECT coalesce(r.title_id, r.publisher_id) AS id, CASE WHEN r.title_id IS NULL THEN 'person' ELSE 'title' END AS kind,
         coalesce(t.name, p.name) AS name, count(*)::int AS count, bool_or(r.reason = 'child_safety') AS urgent, min(r.created_at) AS "since",
         (SELECT array_agg(reason ORDER BY n DESC, reason) FROM (SELECT x.reason, count(*) AS n FROM reports x
            WHERE x.status = 'open' AND coalesce(x.title_id, x.publisher_id) = coalesce(r.title_id, r.publisher_id) GROUP BY x.reason) q) AS reasons,
         CASE WHEN t.id IS NOT NULL THEN json_build_object('name', t.name, 'posterUrl', t.poster_url, 'posterColors', t.poster_colors) END AS art
       FROM reports r LEFT JOIN titles t ON t.id = r.title_id LEFT JOIN users p ON p.id = r.publisher_id
       WHERE r.status = 'open'
       GROUP BY r.title_id, r.publisher_id, t.id, p.id
       ORDER BY urgent DESC, count(*) DESC, min(r.created_at) LIMIT 100`,
    ),
  }))

  // Only the reports the admin has read. One that came in meanwhile stays open.
  app.post<{ Body: { ids: string[] } }>(
    '/admin/reports/dismiss',
    {
      preHandler: requireAdmin,
      schema: { body: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', items: uuid, minItems: 1, maxItems: 100 } } } },
    },
    async (req, reply) => {
      await db.tx(async (query) => {
        const [about] = await query('SELECT coalesce(r.publisher_id, t.publisher_id) AS owner, coalesce(t.name, \'account\') AS what FROM reports r LEFT JOIN titles t ON t.id = r.title_id WHERE r.id = $1', [req.body.ids[0]])
        const count = await close(query, req.user.id, 'dismissed', 'r.id = ANY($3::uuid[])', [req.body.ids])
        if (!count) return
        await query(`INSERT INTO admin_actions (admin_id, target_user_id, action, detail) VALUES ($1, $2, 'reports dismissed', $3)`, [req.user.id, about?.owner ?? null, `${count} about ${about?.what}`])
      })
      return reply.code(204).send()
    },
  )
}
