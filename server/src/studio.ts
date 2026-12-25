import { randomUUID } from 'node:crypto'
import { copyFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify'
import type { Db, Query } from './db.ts'
import { ApiError } from './errors.ts'
import { makePoster } from './ffmpeg.ts'
import { notify, notifyAdmins } from './notifications.ts'
import { notBlocked } from './reports.ts'
import type { VideoStore } from './video.ts'

export const GENRES = ['Action', 'Comedy', 'Drama', 'Horror', 'Romance', 'Thriller', 'Family', 'Documentary']
export const LANGUAGES = ['Hindi', 'English', 'Bengali', 'Gujarati', 'Kannada', 'Malayalam', 'Marathi', 'Punjabi', 'Tamil', 'Telugu']
export const AGE_RATINGS = ['U', 'U/A 7+', 'U/A 13+', 'U/A 16+', 'A']
const MAX_EPISODES = 500
const MAX_POSTER_BYTES = 10 * 1024 * 1024

const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const
const details = {
  // Must contain something other than spaces.
  name: { type: 'string', maxLength: 80, pattern: '\\S' },
  synopsis: { type: 'string', maxLength: 500, pattern: '\\S' },
  genre: { enum: GENRES },
  language: { enum: LANGUAGES },
  ageRating: { enum: AGE_RATINGS },
} as const
interface Details { name: string; synopsis: string; genre: string; language: string; ageRating: string }

/** Drafts and rejected work belong to the publisher. Everything else waits for, or passed, an admin. */
const EDITABLE = `('draft', 'rejected')`
const editable = (status: string) => status === 'draft' || status === 'rejected'

const TITLE = `t.id, t.kind, t.name, t.synopsis, t.genre, t.language, t.age_rating AS "ageRating",
  t.poster_url AS "posterUrl", t.poster_colors AS "posterColors", t.status, t.status_reason AS "statusReason"`
const LATEST_REVIEW = `(SELECT json_build_object('status', r.status, 'reason', r.reason) FROM title_reviews r
  WHERE r.title_id = t.id ORDER BY r.submitted_at DESC LIMIT 1) AS review`

const COLORS = [['#b3261e', '#1a0b12'], ['#1f8a70', '#06231d'], ['#2d6f9e', '#071a29'], ['#6a2bd9', '#0d0524'], ['#c8742c', '#2a1208']]

export function studioRoutes(
  app: FastifyInstance,
  o: { db: Db; videos: VideoStore; requireUser: preHandlerAsyncHookHandler; requireAdmin: preHandlerAsyncHookHandler },
) {
  const { db, videos, requireUser, requireAdmin } = o

  async function requirePublisher(this: FastifyInstance, req: FastifyRequest, reply: any) {
    await requireUser.call(this, req, reply)
    if (req.user.role === 'user') throw new ApiError(403, 'NOT_ALLOWED', 'Only publishers can do this.')
  }

  /** Locks the title, so a change and a submission cannot overlap. */
  async function lockTitle(query: Query, req: FastifyRequest, id: string) {
    const [t] = await query('SELECT * FROM titles WHERE id = $1 AND publisher_id = $2 FOR UPDATE', [id, req.user.id])
    if (!t) throw new ApiError(404, 'TITLE_NOT_FOUND', 'Title not found.')
    if (t.status === 'banned') throw new ApiError(409, 'TITLE_BANNED', 'This title was removed by an admin and cannot be changed.')
    return t
  }
  async function lockEpisode(query: Query, req: FastifyRequest, id: string) {
    const [e] = await query('SELECT title_id FROM episodes WHERE id = $1', [id])
    if (!e) throw new ApiError(404, 'EPISODE_NOT_FOUND', 'Episode not found.')
    const title = await lockTitle(query, req, e.title_id)
    const [episode] = await query('SELECT * FROM episodes WHERE id = $1 FOR UPDATE', [id])
    if (!episode) throw new ApiError(404, 'EPISODE_NOT_FOUND', 'Episode not found.')
    if (!editable(episode.status)) throw new ApiError(409, 'EPISODE_LOCKED', 'This episode is in review or live, so it cannot be changed.')
    return { title, episode }
  }
  const mustBeEditable = (title: any) => {
    if (!editable(title.status)) throw new ApiError(409, 'TITLE_LOCKED', 'This title is in review or live, so its details cannot be changed.')
  }

  async function titlePage(publisherId: string, id: string) {
    const [title] = await db.query(`SELECT ${TITLE}, ${LATEST_REVIEW} FROM titles t WHERE t.id = $1 AND t.publisher_id = $2`, [id, publisherId])
    if (!title) throw new ApiError(404, 'TITLE_NOT_FOUND', 'Title not found.')
    const episodes = await db.query(
      `SELECT e.id, e.season, e.number, e.name, e.is_free AS "isFree", e.status, e.duration_ms AS "durationMs",
         e.video_key IS NOT NULL AS "hasVideo", j.status AS "videoStatus", j.error AS "videoError"
       FROM episodes e LEFT JOIN LATERAL
         (SELECT status, error FROM video_jobs WHERE episode_id = e.id ORDER BY id DESC LIMIT 1) j ON true
       WHERE e.title_id = $1 ORDER BY e.season, e.number`,
      [id],
    )
    return { title, episodes }
  }

  app.get('/publisher/titles', { preHandler: requirePublisher }, async (req) => {
    const [user] = await db.query('SELECT publisher_terms_at FROM users WHERE id = $1', [req.user.id])
    const items = await db.query(
      `SELECT ${TITLE}, ${LATEST_REVIEW},
         (SELECT count(*)::int FROM episodes e WHERE e.title_id = t.id) AS "episodeCount",
         (SELECT count(*)::int FROM episodes e WHERE e.title_id = t.id AND e.status = 'in_review') AS "inReviewCount"
       FROM titles t WHERE t.publisher_id = $1 ORDER BY t.created_at DESC`,
      [req.user.id],
    )
    return { items, termsAccepted: !!user!.publisher_terms_at }
  })

  app.get<{ Params: { id: string } }>(
    '/publisher/titles/:id',
    { preHandler: requirePublisher, schema: { params: idParams } },
    (req) => titlePage(req.user.id, req.params.id),
  )

  app.post<{ Body: Details & { kind: 'movie' | 'series'; acceptTerms?: boolean } }>(
    '/publisher/titles',
    {
      preHandler: requirePublisher,
      schema: {
        body: {
          type: 'object',
          required: ['kind', 'name', 'synopsis', 'genre', 'language', 'ageRating'],
          properties: { ...details, kind: { enum: ['movie', 'series'] }, acceptTerms: { type: 'boolean' } },
        },
      },
    },
    async (req, reply) => {
      const b = req.body
      const id = await db.tx(async (query) => {
        // Publishers added directly by an admin never saw the application form.
        const [user] = await query(
          `UPDATE users SET publisher_terms_at = coalesce(publisher_terms_at, CASE WHEN $2 THEN now() END)
           WHERE id = $1 RETURNING publisher_terms_at`,
          [req.user.id, b.acceptTerms ?? false],
        )
        if (!user!.publisher_terms_at) throw new ApiError(409, 'TERMS_REQUIRED', 'Accept the publisher rules first.')
        const [title] = await query(
          `INSERT INTO titles (publisher_id, kind, name, synopsis, genre, language, age_rating, poster_colors)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [req.user.id, b.kind, b.name.trim(), b.synopsis.trim(), b.genre, b.language, b.ageRating, COLORS[b.name.length % COLORS.length]],
        )
        // A movie is its one video. A series starts with an empty first episode.
        await query('INSERT INTO episodes (title_id, number, name, is_free) VALUES ($1, 1, $2, $3)', [
          title!.id,
          b.kind === 'movie' ? b.name.trim() : 'Episode 1',
          b.kind === 'series',
        ])
        return title!.id
      })
      return reply.code(201).send(await titlePage(req.user.id, id))
    },
  )

  app.patch<{ Params: { id: string }; Body: Partial<Details> }>(
    '/publisher/titles/:id',
    {
      preHandler: requirePublisher,
      schema: { params: idParams, body: { type: 'object', minProperties: 1, additionalProperties: false, properties: details } },
    },
    async (req) => {
      const b = req.body
      await db.tx(async (query) => {
        const t = await lockTitle(query, req, req.params.id)
        mustBeEditable(t)
        await query(
          `UPDATE titles SET name = coalesce($2, name), synopsis = coalesce($3, synopsis), genre = coalesce($4, genre),
             language = coalesce($5, language), age_rating = coalesce($6, age_rating) WHERE id = $1`,
          [t.id, b.name?.trim() ?? null, b.synopsis?.trim() ?? null, b.genre ?? null, b.language ?? null, b.ageRating ?? null],
        )
        if (t.kind === 'movie' && b.name) await query('UPDATE episodes SET name = $2 WHERE title_id = $1', [t.id, b.name.trim()])
      })
      return titlePage(req.user.id, req.params.id)
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/publisher/titles/:id',
    { preHandler: requirePublisher, schema: { params: idParams } },
    async (req, reply) => {
      const files = await db.tx(async (query) => {
        const t = await lockTitle(query, req, req.params.id)
        if (!editable(t.status)) throw new ApiError(409, 'TITLE_LOCKED', 'Only drafts and rejected titles can be deleted.')
        const rows = await query('SELECT video_key FROM episodes WHERE title_id = $1 AND video_key IS NOT NULL', [t.id])
        await query('DELETE FROM titles WHERE id = $1', [t.id])
        return { videos: rows.map((r) => r.video_key as string), poster: t.poster_url as string | null }
      })
      for (const key of files.videos) await videos.remove(key)
      await videos.removePoster(files.poster)
      return reply.code(204).send()
    },
  )

  // ---- Poster ----

  const posterFile = (url: string) => path.join(videos.posterDir, path.basename(url))

  app.addContentTypeParser(/^image\//, { parseAs: 'buffer', bodyLimit: MAX_POSTER_BYTES }, (_req, body, done) => done(null, body))

  app.put<{ Params: { id: string }; Body: Buffer }>(
    '/publisher/titles/:id/poster',
    { preHandler: requirePublisher, bodyLimit: MAX_POSTER_BYTES, schema: { params: idParams } },
    async (req) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new ApiError(415, 'NOT_AN_IMAGE', 'Send the picture itself.')
      const source = videos.newUploadPath()
      const url = `/posters/${randomUUID()}.jpg`
      try {
        await writeFile(source, req.body)
        await makePoster(source, posterFile(url))
        const old = await db.tx(async (query) => {
          const t = await lockTitle(query, req, req.params.id)
          mustBeEditable(t)
          await query('UPDATE titles SET poster_url = $2 WHERE id = $1', [t.id, url])
          return t.poster_url
        })
        await videos.removePoster(old)
      } catch (err) {
        await videos.removePoster(url)
        throw err
      } finally {
        await rm(source, { force: true })
      }
      return titlePage(req.user.id, req.params.id)
    },
  )

  app.get<{ Params: { file: string } }>('/posters/:file', { config: { rateLimit: false } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}\.jpg$/.test(req.params.file)) throw new ApiError(404, 'NOT_FOUND', 'Not found.')
    return reply.sendFile(req.params.file, videos.posterDir)
  })

  // ---- Episodes ----

  app.post<{ Params: { id: string }; Body: { season: number } }>(
    '/publisher/titles/:id/episodes',
    {
      preHandler: requirePublisher,
      schema: {
        params: idParams,
        body: { type: 'object', required: ['season'], properties: { season: { type: 'integer', minimum: 1, maximum: 100 } } },
      },
    },
    async (req, reply) => {
      const { season } = req.body
      await db.tx(async (query) => {
        const t = await lockTitle(query, req, req.params.id)
        if (t.kind === 'movie') throw new ApiError(409, 'MOVIE_HAS_ONE_VIDEO', 'A movie has one video. Create a web series for more.')
        if (!editable(t.status) && t.status !== 'live') throw new ApiError(409, 'TITLE_LOCKED', 'You cannot add episodes to this title now.')
        const [c] = await query(
          `SELECT count(*)::int AS total, coalesce(max(season), 0) AS seasons,
             coalesce(max(number) FILTER (WHERE season = $2), 0) AS last FROM episodes WHERE title_id = $1`,
          [t.id, season],
        )
        if (c!.total >= MAX_EPISODES) throw new ApiError(409, 'TOO_MANY_EPISODES', `A series can have up to ${MAX_EPISODES} episodes.`)
        if (season > c!.seasons + 1) throw new ApiError(400, 'SEASON_GAP', `Add season ${c!.seasons + 1} first.`)
        await query('INSERT INTO episodes (title_id, season, number, name) VALUES ($1, $2, $3, $4)', [
          t.id, season, c!.last + 1, `Episode ${c!.last + 1}`,
        ])
      })
      return reply.code(201).send(await titlePage(req.user.id, req.params.id))
    },
  )

  app.patch<{ Params: { id: string }; Body: { name?: string; isFree?: boolean } }>(
    '/publisher/episodes/:id',
    {
      preHandler: requirePublisher,
      schema: {
        params: idParams,
        body: {
          type: 'object', minProperties: 1, additionalProperties: false,
          properties: { name: details.name, isFree: { type: 'boolean' } },
        },
      },
    },
    async (req) => {
      const titleId = await db.tx(async (query) => {
        const { episode, title } = await lockEpisode(query, req, req.params.id)
        await query('UPDATE episodes SET name = coalesce($2, name), is_free = coalesce($3, is_free) WHERE id = $1', [
          episode.id, req.body.name?.trim() ?? null, req.body.isFree ?? null,
        ])
        return title.id
      })
      return titlePage(req.user.id, titleId)
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/publisher/episodes/:id',
    { preHandler: requirePublisher, schema: { params: idParams } },
    async (req) => {
      const { titleId, key } = await db.tx(async (query) => {
        const { episode, title } = await lockEpisode(query, req, req.params.id)
        const [c] = await query('SELECT count(*)::int AS total FROM episodes WHERE title_id = $1', [title.id])
        if (c!.total === 1) throw new ApiError(409, 'LAST_EPISODE', 'A title needs at least one video. Delete the whole title instead.')
        await query('DELETE FROM episodes WHERE id = $1', [episode.id])
        await renumber(query, title.id)
        return { titleId: title.id as string, key: episode.video_key as string | null }
      })
      if (key) await videos.remove(key)
      return titlePage(req.user.id, titleId)
    },
  )

  /** Closes gaps in seasons and episode numbers, and renames episodes that still have their automatic name. */
  async function renumber(query: Query, titleId: string) {
    // Out of the way first, because two episodes may never share a number, even for a moment.
    await query('UPDATE episodes SET number = number + 100000 WHERE title_id = $1', [titleId])
    await query(
      `UPDATE episodes e SET season = n.season, number = n.number,
         name = CASE WHEN e.name = 'Episode ' || (e.number - 100000) THEN 'Episode ' || n.number ELSE e.name END
       FROM (SELECT id, dense_rank() OVER (ORDER BY season)::int AS season,
               row_number() OVER (PARTITION BY season ORDER BY number)::int AS number
             FROM episodes WHERE title_id = $1) n
       WHERE n.id = e.id`,
      [titleId],
    )
  }

  app.post<{ Params: { id: string }; Body: { direction: 'up' | 'down' } }>(
    '/publisher/episodes/:id/move',
    {
      preHandler: requirePublisher,
      schema: { params: idParams, body: { type: 'object', required: ['direction'], properties: { direction: { enum: ['up', 'down'] } } } },
    },
    async (req) => {
      const titleId = await db.tx(async (query) => {
        const { episode: e, title } = await lockEpisode(query, req, req.params.id)
        const step = req.body.direction === 'up' ? -1 : 1
        const [other] = await query(
          'SELECT id, number, name, status FROM episodes WHERE title_id = $1 AND season = $2 AND number = $3 FOR UPDATE',
          [title.id, e.season, e.number + step],
        )
        if (!other || !editable(other.status)) throw new ApiError(409, 'CANNOT_MOVE', 'This episode cannot move further.')
        const name = (row: any, to: number) => (row.name === `Episode ${row.number}` ? `Episode ${to}` : row.name)
        await query('UPDATE episodes SET number = number + 100000 WHERE id = $1', [e.id])
        await query('UPDATE episodes SET number = $2, name = $3 WHERE id = $1', [other.id, e.number, name(other, e.number)])
        await query('UPDATE episodes SET number = $2, name = $3 WHERE id = $1', [e.id, other.number, name(e, other.number)])
        return title.id
      })
      return titlePage(req.user.id, titleId)
    },
  )

  // ---- Review ----

  app.post<{ Params: { id: string }; Body: { ownsRights: true } }>(
    '/publisher/titles/:id/submit',
    {
      preHandler: requirePublisher,
      schema: { params: idParams, body: { type: 'object', required: ['ownsRights'], properties: { ownsRights: { const: true } } } },
    },
    async (req) => {
      await db.tx(async (query) => {
        const t = await lockTitle(query, req, req.params.id)
        if (!editable(t.status) && t.status !== 'live') throw new ApiError(409, 'TITLE_LOCKED', 'This title cannot be sent for review now.')
        const episodes = await query(
          `SELECT e.*, (SELECT status FROM video_jobs WHERE episode_id = e.id ORDER BY id DESC LIMIT 1) AS video_status
           FROM episodes e WHERE e.title_id = $1 AND e.status IN ${EDITABLE} ORDER BY e.season, e.number FOR UPDATE OF e`,
          [t.id],
        )
        if (!episodes.length) throw new ApiError(409, 'NOTHING_TO_REVIEW', 'Add a new episode first.')
        const [pending] = await query(`SELECT 1 AS yes FROM title_reviews WHERE title_id = $1 AND status = 'pending'`, [t.id])
        if (pending) throw new ApiError(409, 'ALREADY_IN_REVIEW', 'New episodes are already being reviewed. Wait for that to finish.')
        const missing = episodes.find((e) => !e.video_key || e.video_status !== 'ready')
        if (missing) {
          const what = t.kind === 'movie' ? 'The video' : `Season ${missing.season} episode ${missing.number}`
          throw new ApiError(409, 'VIDEO_MISSING', `${what} is not ready. Upload a video and wait for it to finish.`)
        }
        if (!t.poster_url) {
          // Use a frame of the first video, so every title has a real picture.
          const url = `/posters/${randomUUID()}.jpg`
          await copyFile(path.join(videos.publicDir, episodes[0]!.video_key, 'poster.jpg'), posterFile(url))
          await query('UPDATE titles SET poster_url = $2 WHERE id = $1', [t.id, url])
        }
        const [review] = await query('INSERT INTO title_reviews (title_id) VALUES ($1) RETURNING id', [t.id])
        await query(`UPDATE episodes SET status = 'in_review' WHERE title_id = $1 AND status IN ${EDITABLE}`, [t.id])
        if (t.status !== 'live') await query(`UPDATE titles SET status = 'in_review' WHERE id = $1`, [t.id])
        await notifyAdmins(query, {
          eventKey: `review:${review!.id}`,
          kind: 'review_new',
          title: t.status === 'live' ? 'New episodes to review' : 'New title to review',
          body: `${t.name} by ${req.user.name}`,
          data: { reviewId: review!.id, titleId: t.id },
        })
      })
      return titlePage(req.user.id, req.params.id)
    },
  )

  app.post<{ Params: { id: string } }>(
    '/publisher/titles/:id/withdraw',
    { preHandler: requirePublisher, schema: { params: idParams } },
    async (req) => {
      await db.tx(async (query) => {
        const t = await lockTitle(query, req, req.params.id)
        const [review] = await query(
          `UPDATE title_reviews SET status = 'withdrawn', decided_at = now() WHERE title_id = $1 AND status = 'pending' RETURNING id`,
          [t.id],
        )
        if (!review) throw new ApiError(409, 'NOT_IN_REVIEW', 'This title is not in review.')
        await query(`UPDATE episodes SET status = 'draft' WHERE title_id = $1 AND status = 'in_review'`, [t.id])
        if (t.status === 'in_review') await query(`UPDATE titles SET status = 'draft' WHERE id = $1`, [t.id])
      })
      return titlePage(req.user.id, req.params.id)
    },
  )

  app.get('/admin/reviews', { preHandler: requireAdmin }, async () => ({
    items: await db.query(
      `SELECT r.id, r.submitted_at AS "submittedAt", json_build_object('id', p.id, 'name', p.name, 'email', p.email) AS publisher,
         json_build_object('id', t.id, 'kind', t.kind, 'name', t.name, 'synopsis', t.synopsis, 'genre', t.genre, 'language', t.language,
           'ageRating', t.age_rating, 'posterUrl', t.poster_url, 'posterColors', t.poster_colors, 'status', t.status) AS title,
         (SELECT json_agg(json_build_object('id', e.id, 'season', e.season, 'number', e.number, 'name', e.name,
             'durationMs', e.duration_ms, 'isFree', e.is_free) ORDER BY e.season, e.number)
          FROM episodes e WHERE e.title_id = t.id AND e.status = 'in_review') AS episodes
       FROM title_reviews r JOIN titles t ON t.id = r.title_id JOIN users p ON p.id = t.publisher_id
       WHERE r.status = 'pending' AND p.banned_at IS NULL ORDER BY r.submitted_at LIMIT 100`,
    ),
  }))

  async function decide(query: Query, req: FastifyRequest<{ Params: { id: string } }>, status: 'approved' | 'rejected', reason: string | null) {
    const [found] = await query('SELECT title_id FROM title_reviews WHERE id = $1', [req.params.id])
    if (!found) throw new ApiError(404, 'REVIEW_NOT_FOUND', 'Review not found.')
    const [t] = await query('SELECT * FROM titles WHERE id = $1 FOR UPDATE', [found.title_id])
    const [review] = await query(
      `UPDATE title_reviews SET status = $2, reason = $3, decided_at = now(), decided_by = $4 WHERE id = $1 AND status = 'pending' RETURNING id`,
      [req.params.id, status, reason, req.user.id],
    )
    if (!t || !review) throw new ApiError(409, 'ALREADY_DECIDED', 'This was already reviewed or withdrawn.')
    await query('INSERT INTO admin_actions (admin_id, target_user_id, action, detail) VALUES ($1, $2, $3, $4)', [
      req.user.id, t.publisher_id, `title ${status}`, `${t.name} (${t.id})${reason ? `: ${reason}` : ''}`,
    ])
    return t
  }

  app.post<{ Params: { id: string } }>(
    '/admin/reviews/:id/approve',
    { preHandler: requireAdmin, schema: { params: idParams } },
    async (req, reply) => {
      await db.tx(async (query) => {
        const t = await decide(query, req, 'approved', null)
        await query(`UPDATE episodes SET status = 'live' WHERE title_id = $1 AND status = 'in_review'`, [t.id])
        const isNew = t.status === 'in_review'
        if (isNew) await query(`UPDATE titles SET status = 'live', published_at = coalesce(published_at, now()) WHERE id = $1`, [t.id])
        await notify(query, {
          userId: t.publisher_id,
          eventKey: `review:${req.params.id}`,
          kind: 'review_approved',
          title: isNew ? 'Your title is live' : 'Your new episodes are live',
          body: `${t.name} was approved.`,
          data: { titleId: t.id },
        })
        if (t.status === 'live') {
          await query(
            `INSERT INTO notifications (user_id, event_key, kind, title, body, data)
             SELECT w.user_id, $2, 'new_episode', 'New episodes', $3, $4 FROM watchlist w JOIN titles t ON t.id = w.title_id WHERE w.title_id = $1 AND ${notBlocked('w.user_id')}
             ON CONFLICT (user_id, event_key) DO NOTHING`,
            [t.id, `episodes:${req.params.id}`, `New episodes of ${t.name} are out.`, JSON.stringify({ titleId: t.id })],
          )
        }
      })
      return reply.code(204).send()
    },
  )

  app.post<{ Params: { id: string }; Body: { reason: string } }>(
    '/admin/reviews/:id/reject',
    {
      preHandler: requireAdmin,
      schema: {
        params: idParams,
        body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', minLength: 3, maxLength: 500 } } },
      },
    },
    async (req, reply) => {
      await db.tx(async (query) => {
        const t = await decide(query, req, 'rejected', req.body.reason)
        await query(`UPDATE episodes SET status = 'rejected' WHERE title_id = $1 AND status = 'in_review'`, [t.id])
        if (t.status === 'in_review') await query(`UPDATE titles SET status = 'rejected' WHERE id = $1`, [t.id])
        await notify(query, {
          userId: t.publisher_id,
          eventKey: `review:${req.params.id}`,
          kind: 'review_rejected',
          title: 'Changes needed',
          body: `${t.name}: ${req.body.reason}`,
          data: { titleId: t.id },
        })
      })
      return reply.code(204).send()
    },
  )
}
