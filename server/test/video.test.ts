import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { devVerifier } from '../src/google.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let videos: VideoStore
let app: Awaited<ReturnType<typeof buildApp>>
let dir: string
const tokens: Record<string, string> = {}
const ids: Record<string, string> = {}
let titleId: string
let episodes: string[]

const clip = (name: string, size: string, seconds: number, ...extra: string[]) => {
  const file = path.join(dir, name)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=10:d=${seconds}`, ...extra, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file])
  return readFileSync(file)
}
const call = async (method: 'GET' | 'PUT', url: string, who?: string, payload?: any, type?: string) => {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: { ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}), ...(type ? { 'content-type': type } : {}) },
  })
  return { status: res.statusCode, headers: res.headers, raw: res.rawPayload, body: res.headers['content-type']?.toString().includes('json') ? res.json() : null }
}
const upload = async (episode: string, data: Buffer, who = 'pub') => {
  const res = await call('PUT', `/publisher/episodes/${episode}/video`, who, data, 'video/mp4')
  await videos.idle()
  return res
}
const jobOf = async (episode: string) => (await call('GET', `/publisher/episodes/${episode}/video`, 'pub')).body

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'video-test-'))
  db = await openDb()
  videos = new VideoStore(db, path.join(dir, 'media'))
  await videos.start()
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos, mediaSecret: 'test', adminEmails: ['admin@test.dev'] })
  for (const who of ['viewer', 'pub', 'pub2', 'admin']) {
    const res = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${who}@test.dev` } })
    tokens[who] = res.json().token
    ids[who] = res.json().user.id
  }
  await db.query(`UPDATE users SET role = 'publisher' WHERE email LIKE 'pub%'`)
  const [t] = await db.query(
    `INSERT INTO titles (publisher_id, kind, name, genre, language, age_rating) VALUES ($1, 'series', 'Clip', 'Drama', 'Hindi', 'U') RETURNING id`,
    [ids.pub],
  )
  titleId = t!.id
  episodes = []
  for (const n of [1, 2, 3]) {
    const [e] = await db.query(
      `INSERT INTO episodes (title_id, number, name, duration_ms, is_free) VALUES ($1, $2, $3, 1000, $4) RETURNING id`,
      [titleId, n, `Episode ${n}`, n < 3],
    )
    episodes.push(e!.id)
  }
})
after(async () => {
  await videos.stop()
  await app.close()
  await db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('only the owning publisher can upload', async () => {
  const data = Buffer.from('x')
  assert.equal((await upload(episodes[0]!, data, 'viewer')).status, 403)
  assert.equal((await upload(episodes[0]!, data, 'pub2')).status, 404)
  assert.equal((await call('PUT', `/publisher/episodes/${episodes[0]}/video`, 'pub', { a: 1 })).status, 415)
  assert.equal(readdirSync(videos.uploadDir).length, 0)
})

test('bad files are refused with a clear reason and leave nothing behind', async () => {
  writeFileSync(path.join(dir, 'secret.txt'), 'secret')
  const cases: [Buffer, RegExp][] = [
    [Buffer.from('not a video'), /could not be read/],
    [Buffer.from(`#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nfile:${dir}/secret.txt\n#EXT-X-ENDLIST\n`), /could not be read/],
    [clip('wide.mp4', '320x180', 1), /not vertical/],
    [clip('square.mp4', '180x180', 1), /not vertical/],
    [clip('long.mp4', '90x160', 62), /62 seconds long/],
  ]
  for (const [data, reason] of cases) {
    assert.equal((await upload(episodes[0]!, data)).status, 202)
    const job = await jobOf(episodes[0]!)
    assert.equal(job.status, 'failed')
    assert.match(job.error, reason)
  }
  assert.equal(readdirSync(videos.uploadDir).length, 0)
  assert.equal(readdirSync(videos.publicDir).length, 0)
  const inbox = await call('GET', '/notifications', 'pub')
  assert.equal(inbox.body.items.length, cases.length)
  assert.equal(inbox.body.items[0].kind, 'video_failed')
})

test('a good clip becomes several qualities, timeline sheets and a poster', async () => {
  await upload(episodes[0]!, clip('good.mp4', '720x1280', 5, '-f', 'lavfi', '-i', 'sine=d=5'))
  assert.deepEqual(await jobOf(episodes[0]!), { status: 'ready', error: null })
  const { body } = await call('GET', `/episodes/${episodes[0]}/playback`, 'pub')
  assert.ok(Math.abs(body.durationMs - 5000) < 100)
  assert.equal(body.previews.count, 25)
  assert.equal(body.previews.sheets.length, 1)

  const master = (await call('GET', body.url)).raw.toString()
  assert.deepEqual(master.match(/RESOLUTION=\S+?(?=,)/g), ['RESOLUTION=360x640', 'RESOLUTION=540x960', 'RESOLUTION=720x1280'])
  const base = body.url.replace('master.m3u8', '')
  const list = (await call('GET', base + 'v0.m3u8')).raw.toString()
  const segments = list.split('\n').filter((l: string) => l.endsWith('.m4s'))
  assert.equal(segments.length, 3)
  for (const f of ['init_0.mp4', segments[0]!, 'preview_0.jpg', 'poster.jpg']) assert.equal((await call('GET', base + f)).status, 200, f)
  assert.equal(readdirSync(videos.uploadDir).length, 0)
})

test('clips without sound, sideways phone clips and small clips also work', async () => {
  const file = path.join(dir, 'turned.mp4')
  clip('flat.mp4', '320x180', 1)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', path.join(dir, 'flat.mp4'), '-c', 'copy', file])
  await upload(episodes[1]!, readFileSync(file))
  assert.deepEqual(await jobOf(episodes[1]!), { status: 'ready', error: null })
  const { body } = await call('GET', `/episodes/${episodes[1]}/playback`, 'pub')
  assert.match((await call('GET', body.url)).raw.toString(), /RESOLUTION=180x320/)
})

test('video links cannot be changed, guessed or used after they expire', async () => {
  const { body } = await call('GET', `/episodes/${episodes[0]}/playback`, 'pub')
  const [, , expires, signature, key] = body.url.split('/')
  const other = (await call('GET', `/episodes/${episodes[1]}/playback`, 'pub')).body.url.split('/')[4]
  assert.equal((await call('GET', `/media/${expires}/${signature}/${other}/master.m3u8`)).status, 403)
  assert.equal((await call('GET', `/media/${Number(expires) + 1}/${signature}/${key}/master.m3u8`)).status, 403)
  assert.equal((await call('GET', `/media/${expires}/x/${key}/master.m3u8`)).status, 403)
  assert.equal((await call('GET', `/media/${expires}/${signature}/${key}/..%2f..%2fsecret.txt`)).status, 404)
  const realNow = Date.now
  try {
    Date.now = () => realNow() + 3 * 3600_000
    assert.equal((await call('GET', body.url)).status, 403)
  } finally {
    Date.now = realNow
  }
})

test('viewers see only live, free, converted episodes', async () => {
  const url = (i: number) => `/episodes/${episodes[i]}/playback`
  assert.equal((await call('GET', url(0))).status, 401)
  assert.equal((await call('GET', url(0), 'viewer')).status, 404)
  assert.equal((await call('GET', url(0), 'pub2')).status, 404)
  assert.equal((await call('GET', url(0), 'admin')).status, 200)
  await db.query(`UPDATE titles SET status = 'live', published_at = now() WHERE id = $1`, [titleId])
  await db.query(`UPDATE episodes SET status = 'live' WHERE title_id = $1`, [titleId])
  assert.equal((await call('GET', url(0), 'viewer')).status, 200)
  assert.equal((await call('GET', url(2), 'viewer')).body.code, 'NEEDS_PLAN')
  assert.equal((await call('GET', url(2), 'admin')).body.code, 'VIDEO_NOT_READY')
})

test('a live video cannot be swapped; a replacement removes the old files', async () => {
  const data = clip('new.mp4', '90x160', 1)
  assert.equal((await upload(episodes[0]!, data)).body.code, 'EPISODE_LOCKED')
  await db.query(`UPDATE episodes SET status = 'rejected' WHERE title_id = $1`, [titleId])
  const before = readdirSync(videos.publicDir)
  assert.equal((await upload(episodes[0]!, data)).status, 202)
  const now = readdirSync(videos.publicDir)
  assert.equal(now.length, before.length)
  assert.notDeepEqual(now.sort(), before.sort())
  await db.query(`UPDATE episodes SET status = 'live' WHERE title_id = $1`, [titleId])
})

test('continue watching follows the viewer and moves to the next episode', async () => {
  const put = (i: number, body: object) => call('PUT', `/episodes/${episodes[i]}/progress`, 'viewer', body)
  const row = async () => (await call('GET', '/home', 'viewer')).body.rows.find((r: any) => r.id === 'continue')?.items[0]?.resume
  assert.equal(await row(), undefined)
  assert.equal((await put(0, { positionMs: 500 })).status, 204)
  assert.equal((await row()).number, 1)
  assert.ok((await row()).progress > 0.3)
  await put(0, { positionMs: 1000, finished: true })
  assert.deepEqual([(await row()).number, (await row()).progress], [2, 0])
  assert.equal((await call('GET', `/titles/${titleId}`, 'viewer')).body.title.resume.episodeId, episodes[1])
  assert.equal((await put(2, { positionMs: 1 })).status, 402)
  assert.equal((await put(0, { positionMs: 60001 })).status, 400)
  await db.query('UPDATE episodes SET is_free = true WHERE id = $1', [episodes[2]])
  await put(2, { positionMs: 1000, finished: true })
  assert.equal(await row(), undefined)
})

test('a conversion interrupted by a restart is finished afterwards', async () => {
  const file = videos.newUploadPath()
  writeFileSync(file, clip('again.mp4', '90x160', 1))
  await db.query(`INSERT INTO video_jobs (episode_id, source_file, status, attempts) VALUES ($1, $2, 'processing', 1)`, [episodes[2], file])
  await videos.start()
  await videos.idle()
  assert.equal((await jobOf(episodes[2]!)).status, 'ready')
  assert.equal(existsSync(file), false)
})
