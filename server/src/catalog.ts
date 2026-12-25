import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify'
import type { Db } from './db.ts'
import { ApiError } from './errors.ts'
import { notBlocked } from './reports.ts'

// Titles are visible only while live and while their publisher is not banned.
const LIVE = `FROM titles t JOIN users p ON p.id = t.publisher_id AND p.banned_at IS NULL`
const CARD = `t.id, t.kind, t.name, t.genre, t.language, t.age_rating AS "ageRating",
  t.poster_url AS "posterUrl", t.poster_colors AS "posterColors"`

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const

export function catalogRoutes(app: FastifyInstance, db: Db, requireUser: preHandlerAsyncHookHandler) {
  app.get('/home', { preHandler: requireUser }, async (req) => {
    const [resume, featured, latest, movies, series, watchlist, genres] = await Promise.all([
      db.query(
        `SELECT ${CARD}, json_build_object('episodeId', e.id, 'season', e.season, 'number', e.number,
             'progress', least(1, w.position_ms::float / e.duration_ms)) AS resume
         ${LIVE} JOIN watch_progress w ON w.title_id = t.id AND w.user_id = $1 JOIN episodes e ON e.id = w.episode_id AND e.status = 'live'
         WHERE t.status = 'live' AND ${notBlocked('$1')} ORDER BY w.updated_at DESC LIMIT 15`,
        [req.user.id],
      ),
      db.query(
        `SELECT ${CARD}, t.synopsis ${LIVE} WHERE t.status = 'live' AND t.featured AND ${notBlocked('$1')} ORDER BY t.published_at DESC LIMIT 5`,
        [req.user.id],
      ),
      db.query(`SELECT ${CARD} ${LIVE} WHERE t.status = 'live' AND ${notBlocked('$1')} ORDER BY t.published_at DESC LIMIT 15`, [req.user.id]),
      db.query(`SELECT ${CARD} ${LIVE} WHERE t.status = 'live' AND t.kind = 'movie' AND ${notBlocked('$1')} ORDER BY t.published_at DESC LIMIT 15`, [req.user.id]),
      db.query(`SELECT ${CARD} ${LIVE} WHERE t.status = 'live' AND t.kind = 'series' AND ${notBlocked('$1')} ORDER BY t.published_at DESC LIMIT 15`, [req.user.id]),
      db.query(
        `SELECT ${CARD} ${LIVE} JOIN watchlist w ON w.title_id = t.id AND w.user_id = $1
         WHERE t.status = 'live' AND ${notBlocked('$1')} ORDER BY w.added_at DESC LIMIT 15`,
        [req.user.id],
      ),
      db.query(
        `SELECT * FROM (
           SELECT ${CARD}, row_number() OVER (PARTITION BY t.genre ORDER BY t.published_at DESC) AS place
           ${LIVE} WHERE t.status = 'live' AND ${notBlocked('$1')}) g
         WHERE place <= 15 ORDER BY genre, place`,
        [req.user.id],
      ),
    ])
    const rows = [
      { id: 'continue', name: 'Continue watching', items: resume },
      { id: 'watchlist', name: 'My watchlist', items: watchlist },
      { id: 'latest', name: 'Latest releases', items: latest },
      { id: 'series', name: 'Web series', items: series },
      { id: 'movies', name: '60-second movies', items: movies },
    ]
    for (const { place, ...card } of genres) {
      const id = `genre:${card.genre}`
      let row = rows.find((r) => r.id === id)
      if (!row) rows.push((row = { id, name: card.genre, items: [] }))
      row.items.push(card)
    }
    return { featured, rows: rows.filter((r) => r.items.length > 0) }
  })

  app.get<{ Querystring: { q?: string; kind?: string } }>(
    '/search',
    {
      preHandler: requireUser,
      schema: {
        querystring: {
          type: 'object',
          properties: { q: { type: 'string', maxLength: 100 }, kind: { enum: ['movie', 'series'] } },
        },
      },
    },
    async (req) => ({
      items: await db.query(
        `SELECT ${CARD} ${LIVE} WHERE t.status = 'live' AND ${notBlocked('$3')}
           AND ($2::text IS NULL OR t.kind = $2)
           AND ($1 = '' OR strpos(lower(concat_ws(' ', t.name, t.genre, t.language, p.name)), lower($1)) > 0)
         ORDER BY ($1 <> '' AND strpos(lower(t.name), lower($1)) = 1) DESC, t.published_at DESC LIMIT 60`,
        [(req.query.q ?? '').trim(), req.query.kind ?? null, req.user.id],
      ),
    }),
  )

  app.get<{ Params: { id: string }; Querystring: { preview?: boolean } }>(
    '/titles/:id',
    {
      preHandler: requireUser,
      schema: { params: idParams, querystring: { type: 'object', properties: { preview: { type: 'boolean' } } } },
    },
    async (req) => {
      // Preview shows work that is not public yet, to its publisher and to admins only.
      const preview = req.query.preview ?? false
      const [title] = await db.query(
        `SELECT ${CARD}, t.synopsis, p.id AS "publisherId", p.name AS "publisherName", t.published_at AS "publishedAt", NOT ${notBlocked('$2')} AS blocked,
           EXISTS (SELECT 1 FROM watchlist w WHERE w.title_id = t.id AND w.user_id = $2) AS "inWatchlist",
           (SELECT json_build_object('episodeId', w.episode_id, 'positionMs', w.position_ms)
            FROM watch_progress w WHERE w.title_id = t.id AND w.user_id = $2) AS resume
         ${LIVE} WHERE t.id = $1 AND (t.status = 'live' OR ($3 AND (t.publisher_id = $2 OR $4)))`,
        [req.params.id, req.user.id, preview, req.user.role === 'admin'],
      )
      if (!title) throw new ApiError(404, 'TITLE_NOT_FOUND', 'This title is not available.')
      const { blocked, ...shown } = title
      if (blocked && !preview) throw new ApiError(403, 'BLOCKED', `You blocked ${title.publisherName}. You can unblock them in Settings.`)
      const episodes = await db.query(
        `SELECT e.id, e.season, e.number, e.name, e.duration_ms AS "durationMs", is_free AS "isFree"
         FROM episodes e JOIN titles t ON t.id = e.title_id
         WHERE e.title_id = $1 AND (e.status = 'live' OR ($3 AND e.video_key IS NOT NULL AND (t.publisher_id = $2 OR $4)))
         ORDER BY season, number`,
        [title.id, req.user.id, preview, req.user.role === 'admin'],
      )
      const more = await db.query(
        `SELECT ${CARD} ${LIVE} WHERE t.status = 'live' AND t.genre = $1 AND t.id <> $2 AND ${notBlocked('$3')} ORDER BY t.published_at DESC LIMIT 12`,
        [title.genre, title.id, req.user.id],
      )
      return { title: shown, episodes, more }
    },
  )

  app.get('/watchlist', { preHandler: requireUser }, async (req) => ({
    items: await db.query(
      `SELECT ${CARD} ${LIVE} JOIN watchlist w ON w.title_id = t.id AND w.user_id = $1
       WHERE t.status = 'live' AND ${notBlocked('$1')} ORDER BY w.added_at DESC`,
      [req.user.id],
    ),
  }))

  app.put<{ Params: { id: string } }>(
    '/watchlist/:id',
    { preHandler: requireUser, schema: { params: idParams } },
    async (req, reply) => {
      const [live] = await db.query(`SELECT 1 AS ok ${LIVE} WHERE t.id = $1 AND t.status = 'live'`, [req.params.id])
      if (!live) throw new ApiError(404, 'TITLE_NOT_FOUND', 'This title is not available.')
      await db.query('INSERT INTO watchlist (user_id, title_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        req.user.id,
        req.params.id,
      ])
      return reply.code(204).send()
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/watchlist/:id',
    { preHandler: requireUser, schema: { params: idParams } },
    async (req, reply) => {
      await db.query('DELETE FROM watchlist WHERE user_id = $1 AND title_id = $2', [req.user.id, req.params.id])
      return reply.code(204).send()
    },
  )
}
