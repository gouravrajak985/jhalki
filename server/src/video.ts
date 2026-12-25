import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import fastifyStatic from '@fastify/static'
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify'
import { hasPlan } from './billing.ts'
import type { Db, Query } from './db.ts'
import { addWatchTime } from './earnings.ts'
import { ApiError } from './errors.ts'
import { convert, PREVIEW, VideoRejected } from './ffmpeg.ts'
import { notify } from './notifications.ts'

const MAX_UPLOAD_BYTES = 500 * 1024 * 1024
const MAX_ATTEMPTS = 3
const HOUR = 3600

/** Stores uploads and converts them, one at a time, in the background. */
export class VideoStore {
  readonly publicDir: string
  readonly uploadDir: string
  readonly posterDir: string
  readonly db: Db
  readonly onError: (err: unknown) => void
  #running: Promise<void> | null = null
  #again = false
  #stopped = false

  constructor(db: Db, dir: string, onError: (err: unknown) => void = console.error) {
    this.db = db
    this.publicDir = path.resolve(dir, 'public')
    this.uploadDir = path.resolve(dir, 'uploads')
    this.posterDir = path.resolve(dir, 'posters')
    this.onError = onError
  }

  /** Continues conversions that a restart interrupted. Assumes this is the only server converting. */
  async start() {
    await mkdir(this.publicDir, { recursive: true })
    await mkdir(this.uploadDir, { recursive: true })
    await mkdir(this.posterDir, { recursive: true })
    await this.db.query(`UPDATE video_jobs SET status = 'queued' WHERE status = 'processing'`)
    this.kick()
  }

  remove(key: string) {
    return rm(path.join(this.publicDir, key), { recursive: true, force: true })
  }

  /** Takes the address a title has, such as /posters/x.jpg. */
  async removePoster(url: string | null) {
    if (url) await rm(path.join(this.posterDir, path.basename(url)), { force: true })
  }

  newUploadPath() {
    return path.join(this.uploadDir, randomUUID())
  }

  /** Call kick() after the surrounding transaction ends. */
  async add(episodeId: string, sourceFile: string, query: Query = this.db.query) {
    await query(
      'INSERT INTO video_jobs (episode_id, source_file) VALUES ($1, $2)',
      [episodeId, sourceFile],
    )
  }

  kick() {
    this.#again = true
    this.#running ??= this.#work().finally(() => {
      this.#running = null
      if (this.#again && !this.#stopped) this.kick()
    })
  }

  /** Resolves when nothing is waiting. */
  async idle() {
    while (this.#running) await this.#running
  }

  async stop() {
    this.#stopped = true
    await this.#running
  }

  async #work() {
    try {
      while (this.#again && !this.#stopped) {
        this.#again = false
        while (!this.#stopped && (await this.#convertNext()));
      }
    } catch (err) {
      this.onError(err)
    }
  }

  async #convertNext() {
    const [job] = await this.db.query(
      `UPDATE video_jobs SET status = 'processing', attempts = attempts + 1
       WHERE id = (SELECT id FROM video_jobs WHERE status = 'queued' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id::int AS id, episode_id, source_file, attempts`,
    )
    if (!job) return false

    const key = randomUUID()
    const work = path.join(this.uploadDir, `work-${key}`)
    try {
      await mkdir(work, { recursive: true })
      const result = await convert(job.source_file, work)
      await rename(work, path.join(this.publicDir, key))
      await this.#finish(job, key, result)
    } catch (err) {
      await rm(work, { recursive: true, force: true })
      const rejected = err instanceof VideoRejected
      if (!rejected) this.onError(err)
      if (!rejected && job.attempts < MAX_ATTEMPTS) {
        await this.db.query(`UPDATE video_jobs SET status = 'queued' WHERE id = $1`, [job.id])
        return true
      }
      await this.#fail(job, rejected ? err.message : 'We could not convert this video. Please upload it again.')
    }
    await rm(job.source_file, { force: true })
    return true
  }

  async #finish(job: any, key: string, result: { durationMs: number; previewCount: number }) {
    const unused = await this.db.tx(async (query) => {
      await query(`UPDATE video_jobs SET status = 'ready', error = NULL WHERE id = $1`, [job.id])
      const [episode] = await query(
        `SELECT e.video_key, e.video_job_id::int AS video_job_id, e.season, e.number, t.id AS title_id, t.name, t.kind, t.publisher_id
         FROM episodes e JOIN titles t ON t.id = e.title_id WHERE e.id = $1 FOR UPDATE OF e`,
        [job.episode_id],
      )
      // The episode was deleted, or a newer upload is already in place.
      if (!episode || (episode.video_job_id ?? 0) > job.id) return key
      await query(
        'UPDATE episodes SET video_key = $2, video_job_id = $3, duration_ms = $4, preview_count = $5 WHERE id = $1',
        [job.episode_id, key, job.id, result.durationMs, result.previewCount],
      )
      await notify(query, {
        userId: episode.publisher_id,
        eventKey: `video:${job.id}`,
        kind: 'video_ready',
        title: 'Video ready',
        body: `${label(episode)} is converted and ready.`,
        data: { titleId: episode.title_id, episodeId: job.episode_id },
      })
      return episode.video_key as string | null
    })
    if (unused) await this.remove(unused)
  }

  async #fail(job: any, message: string) {
    await this.db.tx(async (query) => {
      await query(`UPDATE video_jobs SET status = 'failed', error = $2 WHERE id = $1`, [job.id, message])
      const [episode] = await query(
        `SELECT e.season, e.number, t.id AS title_id, t.name, t.kind, t.publisher_id
         FROM episodes e JOIN titles t ON t.id = e.title_id WHERE e.id = $1`,
        [job.episode_id],
      )
      if (!episode) return
      await notify(query, {
        userId: episode.publisher_id,
        eventKey: `video:${job.id}`,
        kind: 'video_failed',
        title: 'Video not accepted',
        body: `${label(episode)}: ${message}`,
        data: { titleId: episode.title_id, episodeId: job.episode_id },
      })
    })
  }
}

const label = (e: any) => (e.kind === 'movie' ? e.name : `${e.name} S${e.season} E${e.number}`)

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const

export async function videoRoutes(
  app: FastifyInstance,
  o: { db: Db; videos: VideoStore; secret: string; requireUser: preHandlerAsyncHookHandler },
) {
  const { db, videos, secret, requireUser } = o
  await app.register(fastifyStatic, { root: videos.publicDir, serve: false, maxAge: HOUR * 1000, immutable: true })

  const sign = (key: string, expires: number) =>
    createHmac('sha256', secret).update(`${key}.${expires}`).digest('base64url')

  /** The signature is part of the path, so every file next to the playlist is covered by it. */
  function mediaBase(key: string) {
    // Rounded to the hour, so the phone can reuse what it already downloaded.
    const expires = (Math.floor(Date.now() / 1000 / HOUR) + 2) * HOUR
    return `/media/${expires}/${sign(key, expires)}/${key}`
  }

  app.get<{ Params: { expires: string; signature: string; key: string; file: string } }>(
    '/media/:expires/:signature/:key/:file',
    { config: { rateLimit: false } },
    async (req, reply) => {
      const { expires, signature, key, file } = req.params
      const given = Buffer.from(signature)
      const wanted = Buffer.from(sign(key, Number(expires)))
      const valid = given.length === wanted.length && timingSafeEqual(given, wanted)
      if (!valid || Number(expires) * 1000 < Date.now()) throw new ApiError(403, 'LINK_EXPIRED', 'This video link has expired.')
      if (!/^[a-z0-9_]+\.(m3u8|m4s|mp4|jpg)$/.test(file)) throw new ApiError(404, 'NOT_FOUND', 'Not found.')
      if (file.endsWith('.m3u8')) reply.type('application/vnd.apple.mpegurl')
      if (file.endsWith('.m4s')) reply.type('video/iso.segment')
      return reply.sendFile(`${key}/${file}`)
    },
  )

  /** Loads an episode this user may watch, or explains why not. */
  async function watchable(req: FastifyRequest<{ Params: { id: string } }>) {
    const [e] = await db.query(
      `SELECT e.*, t.status AS title_status, t.publisher_id, p.banned_at AS publisher_banned, ${hasPlan('$2')} AS has_plan
       FROM episodes e JOIN titles t ON t.id = e.title_id JOIN users p ON p.id = t.publisher_id WHERE e.id = $1`,
      [req.params.id, req.user.id],
    )
    // Admins review titles before they are public, and publishers check their own.
    const insider = e && (req.user.role === 'admin' || e.publisher_id === req.user.id)
    if (!e || (!insider && (e.status !== 'live' || e.title_status !== 'live' || e.publisher_banned))) {
      throw new ApiError(404, 'EPISODE_NOT_FOUND', 'This video is not available.')
    }
    if (!insider && !e.is_free && !e.has_plan) throw new ApiError(402, 'NEEDS_PLAN', 'This episode needs a plan.')
    return Object.assign(e, { insider: !!insider })
  }

  app.get<{ Params: { id: string } }>(
    '/episodes/:id/playback',
    { preHandler: requireUser, schema: { params: idParams } },
    async (req) => {
      const e = await watchable(req)
      if (!e.video_key) throw new ApiError(409, 'VIDEO_NOT_READY', 'This video is not ready yet.')
      const base = mediaBase(e.video_key)
      const { columns, rows } = PREVIEW
      return {
        url: `${base}/master.m3u8`,
        posterUrl: `${base}/poster.jpg`,
        durationMs: e.duration_ms,
        previews: {
          ...PREVIEW,
          count: e.preview_count,
          sheets: Array.from({ length: Math.ceil(e.preview_count / (columns * rows)) }, (_, i) => `${base}/preview_${i}.jpg`),
        },
      }
    },
  )

  app.put<{ Params: { id: string }; Body: { positionMs: number; finished?: boolean; watchedMs?: number } }>(
    '/episodes/:id/progress',
    {
      preHandler: requireUser,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['positionMs'],
          properties: { positionMs: { type: 'integer', minimum: 0, maximum: 60_000 }, finished: { type: 'boolean' }, watchedMs: { type: 'integer', minimum: 0, maximum: 600_000 } },
        },
      },
    },
    async (req, reply) => {
      const e = await watchable(req)
      // Publishers watching their own work, and admins checking it, do not count.
      if (req.body.watchedMs && !e.insider) {
        await addWatchTime(db, { sessionId: req.sessionId, userId: req.user.id, titleId: e.title_id, ms: req.body.watchedMs, onPlan: e.has_plan })
      }
      let episodeId: string | undefined = e.id
      let position = req.body.positionMs
      if (req.body.finished) {
        const [next] = await db.query(
          'SELECT id FROM episodes WHERE title_id = $1 AND status = \'live\' AND (season, number) > ($2, $3) ORDER BY season, number LIMIT 1',
          [e.title_id, e.season, e.number],
        )
        episodeId = next?.id
        position = 0
      }
      if (episodeId) {
        await db.query(
          `INSERT INTO watch_progress (user_id, title_id, episode_id, position_ms) VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, title_id) DO UPDATE SET episode_id = $3, position_ms = $4, updated_at = now()`,
          [req.user.id, e.title_id, episodeId, position],
        )
      } else {
        await db.query('DELETE FROM watch_progress WHERE user_id = $1 AND title_id = $2', [req.user.id, e.title_id])
      }
      return reply.code(204).send()
    },
  )

  // ---- Publisher ----

  async function ownEpisode(req: FastifyRequest<{ Params: { id: string } }>) {
    if (req.user.role === 'user') throw new ApiError(403, 'NOT_ALLOWED', 'Only publishers can do this.')
    const [e] = await db.query(
      'SELECT e.id, e.status, t.status AS title_status, t.publisher_id FROM episodes e JOIN titles t ON t.id = e.title_id WHERE e.id = $1',
      [req.params.id],
    )
    if (!e || e.publisher_id !== req.user.id) throw new ApiError(404, 'EPISODE_NOT_FOUND', 'Episode not found.')
    return e
  }
  // Otherwise an approved video could be swapped for one no admin has seen.
  const mustBeEditable = (e: any) => {
    if (e.title_status === 'banned' || !['draft', 'rejected'].includes(e.status)) {
      throw new ApiError(409, 'EPISODE_LOCKED', 'This episode is in review or live, so its video cannot be changed.')
    }
  }

  // Hand the upload over as a stream instead of loading it into memory.
  app.addContentTypeParser(/^video\//, (_req, payload, done) => done(null, payload))

  app.put<{ Params: { id: string } }>(
    '/publisher/episodes/:id/video',
    {
      preHandler: requireUser,
      bodyLimit: MAX_UPLOAD_BYTES,
      schema: { params: idParams },
      config: { rateLimit: { max: 60, timeWindow: '1 hour' } },
    },
    async (req, reply) => {
      const episode = await ownEpisode(req)
      mustBeEditable(episode)
      if (!/^video\//.test(req.headers['content-type'] ?? '')) {
        throw new ApiError(415, 'NOT_A_VIDEO', 'Send the video file itself.')
      }
      const file = videos.newUploadPath()
      let bytes = 0
      const limit = new Transform({
        transform(chunk, _enc, done) {
          bytes += chunk.length
          done(bytes > MAX_UPLOAD_BYTES ? new ApiError(413, 'FILE_TOO_LARGE', 'The file is over 500 MB.') : null, chunk)
        },
      })
      try {
        await pipeline(req.body as Readable, limit, createWriteStream(file))
        if (!bytes) throw new ApiError(400, 'EMPTY_FILE', 'The file is empty.')
        await db.tx(async (query) => {
          // The title may have been sent for review while this upload was running.
          const [now] = await query(
            `SELECT e.status, t.status AS title_status FROM titles t JOIN episodes e ON e.title_id = t.id
             WHERE e.id = $1 FOR UPDATE`,
            [episode.id],
          )
          if (!now) throw new ApiError(404, 'EPISODE_NOT_FOUND', 'Episode not found.')
          mustBeEditable(now)
          await videos.add(episode.id, file, query)
        })
      } catch (err) {
        await rm(file, { force: true })
        throw err
      }
      videos.kick()
      return reply.code(202).send({ status: 'queued' })
    },
  )

  app.get<{ Params: { id: string } }>(
    '/publisher/episodes/:id/video',
    { preHandler: requireUser, schema: { params: idParams } },
    async (req) => {
      const episode = await ownEpisode(req)
      const [job] = await db.query(
        'SELECT status, error FROM video_jobs WHERE episode_id = $1 ORDER BY id DESC LIMIT 1',
        [episode.id],
      )
      return job ?? { status: 'none', error: null }
    },
  )
}
