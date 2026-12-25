import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { devVerifier } from '../src/google.ts'
import { cleanPageUrl } from '../src/pages.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let videos: VideoStore
let app: Awaited<ReturnType<typeof buildApp>>
let dir: string
let clip: Buffer
let picture: Buffer
const tokens: Record<string, string> = {}
const ids: Record<string, string> = {}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const call = async (method: Method, url: string, who: string, payload?: any, type?: string) => {
  const res = await app.inject({
    method, url, payload,
    headers: { authorization: `Bearer ${tokens[who]}`, ...(type ? { 'content-type': type } : {}) },
  })
  return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : null, raw: res.rawPayload }
}
async function login(who: string) {
  const res = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${who}@test.dev` } })
  tokens[who] = res.json().token
  ids[who] = res.json().user.id
}
const details = { name: 'Night Bus', synopsis: 'It never stops.', genre: 'Horror', language: 'Hindi', ageRating: 'U/A 16+' }
const create = async (kind: string, extra = {}) =>
  (await call('POST', '/publisher/titles', 'pub', { ...details, kind, acceptTerms: true, ...extra })).body
const upload = async (episode: string) => {
  const res = await call('PUT', `/publisher/episodes/${episode}/video`, 'pub', clip, 'video/mp4')
  await videos.idle()
  return res
}
const page = async (id: string) => (await call('GET', `/publisher/titles/${id}`, 'pub')).body
const submit = (id: string) => call('POST', `/publisher/titles/${id}/submit`, 'pub', { ownsRights: true })
const reviewOf = async (id: string) => (await call('GET', '/admin/reviews', 'admin')).body.items.find((r: any) => r.title.id === id)
const kinds = async (who: string) => (await call('GET', '/notifications', who)).body.items.map((n: any) => n.kind)

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'studio-test-'))
  const make = (name: string, ...args: string[]) => {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', ...args, path.join(dir, name)])
    return readFileSync(path.join(dir, name))
  }
  clip = make('c.mp4', 'testsrc2=s=90x160:r=10:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p')
  picture = make('p.png', 'testsrc2=s=300x200:d=1', '-frames:v', '1')
  db = await openDb()
  videos = new VideoStore(db, path.join(dir, 'media'))
  await videos.start()
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos, mediaSecret: 'test', adminEmails: ['admin@test.dev'] })
  for (const who of ['admin', 'viewer', 'pub', 'rival', 'asha', 'ravi']) await login(who)
  await db.query(`UPDATE users SET role = 'publisher' WHERE email IN ('pub@test.dev', 'rival@test.dev')`)
})
after(async () => {
  await videos.stop()
  await app.close()
  await db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('page addresses are cleaned, and posts, videos and other sites are refused', () => {
  const good: [any, string, string][] = [
    ['instagram', '@Asha.Films', 'https://www.instagram.com/asha.films/'],
    ['instagram', 'https://www.instagram.com/asha_films/?hl=en', 'https://www.instagram.com/asha_films/'],
    ['instagram', 'instagram.com/asha', 'https://www.instagram.com/asha/'],
    ['youtube', '@AshaFilms', 'https://www.youtube.com/@AshaFilms'],
    ['youtube', 'https://m.youtube.com/@AshaFilms/videos', 'https://www.youtube.com/@AshaFilms'],
    ['youtube', 'youtube.com/channel/UC1234567890123456789012', 'https://www.youtube.com/channel/UC1234567890123456789012'],
  ]
  for (const [platform, input, out] of good) assert.equal(cleanPageUrl(platform, input), out)
  const bad: [any, string][] = [
    ['instagram', 'https://www.instagram.com/reel/abc123/'], ['instagram', 'https://evil.com/asha'], ['instagram', 'https://instagram.com.evil.com/asha'],
    ['instagram', 'youtube.com/@asha'], ['instagram', 'two words'], ['instagram', ''], ['instagram', 'javascript:alert(1)'],
    ['youtube', 'https://www.youtube.com/watch?v=abc'], ['youtube', 'https://youtu.be/abc'], ['youtube', 'https://www.youtube.com/shorts/abc'],
  ]
  for (const [platform, input] of bad) assert.equal(cleanPageUrl(platform, input), null, input)
})

test('apply, get rejected, apply again, get accepted', async () => {
  const apply = (extra = {}) => call('POST', '/publisher/application', 'asha', { platform: 'instagram', page: '@asha', phone: '98765 43210', acceptTerms: true, ...extra })
  assert.equal((await apply()).body.code, 'NO_CODE')
  const { body: first } = await call('GET', '/publisher/application', 'asha')
  assert.match(first.code, /^MINUTE-[A-Z2-9]{8}$/)
  assert.equal((await call('GET', '/publisher/application', 'asha')).body.code, first.code)
  assert.equal((await apply({ acceptTerms: false })).status, 400)
  assert.equal((await apply({ phone: '12345' })).body.code, 'BAD_PHONE')
  assert.equal((await apply({ page: 'instagram.com/p/xyz' })).body.code, 'BAD_PAGE')
  assert.equal((await apply()).status, 201)
  assert.equal((await apply()).body.code, 'ALREADY_APPLIED')

  assert.equal((await call('GET', '/admin/applications', 'asha')).status, 403)
  const [request] = (await call('GET', '/admin/applications', 'admin')).body.items
  assert.equal(request.code, first.code)
  assert.equal((await call('POST', `/admin/applications/${request.id}/reject`, 'admin', { reason: 'Code not found on the page.' })).status, 204)
  assert.equal((await call('POST', `/admin/applications/${request.id}/accept`, 'admin')).body.code, 'ALREADY_DECIDED')
  assert.equal((await call('GET', '/publisher/application', 'asha')).body.application.reason, 'Code not found on the page.')

  await apply()
  const [again] = (await call('GET', '/admin/applications', 'admin')).body.items
  assert.equal((await call('POST', `/admin/applications/${again.id}/accept`, 'admin')).status, 204)
  assert.equal((await call('GET', '/me', 'asha')).body.user.role, 'publisher')
  assert.deepEqual(await kinds('asha'), ['application_accepted', 'application_rejected'])
  assert.equal((await apply()).body.code, 'ALREADY_PUBLISHER')

  await call('GET', '/publisher/application', 'ravi')
  const copy = await call('POST', '/publisher/application', 'ravi', { platform: 'instagram', page: 'instagram.com/ASHA', phone: '9876543211', acceptTerms: true })
  assert.equal(copy.body.code, 'PAGE_TAKEN')
})

test('viewers cannot publish, publishers see only their own work, terms come first', async () => {
  assert.equal((await call('POST', '/publisher/titles', 'viewer', { ...details, kind: 'movie', acceptTerms: true })).status, 403)
  assert.equal((await call('POST', '/publisher/titles', 'pub', { ...details, kind: 'movie' })).body.code, 'TERMS_REQUIRED')
  assert.equal((await call('POST', '/publisher/titles', 'pub', { ...details, name: '   ', kind: 'movie', acceptTerms: true })).status, 400)
  const { title, episodes } = await create('movie')
  for (const [method, url, body] of [
    ['GET', `/publisher/titles/${title.id}`], ['PATCH', `/publisher/titles/${title.id}`, { name: 'x' }], ['DELETE', `/publisher/titles/${title.id}`],
    ['PATCH', `/publisher/episodes/${episodes[0].id}`, { isFree: true }], ['POST', `/publisher/titles/${title.id}/submit`, { ownsRights: true }],
  ] as [Method, string, any][]) {
    assert.equal((await call(method, url, 'rival', body)).status, 404, `${method} ${url}`)
  }
  assert.equal((await call('GET', '/publisher/titles', 'rival')).body.items.length, 0)
})

test('episodes can be added, moved, renamed and deleted, and numbers stay in order', async () => {
  const { title } = await create('series')
  const add = (season: number) => call('POST', `/publisher/titles/${title.id}/episodes`, 'pub', { season })
  await add(1)
  await add(1)
  assert.equal((await add(3)).body.code, 'SEASON_GAP')
  let { body } = await add(2)
  const order = (b: any) => b.episodes.map((e: any) => `${e.season}.${e.number} ${e.name}`)
  assert.deepEqual(order(body), ['1.1 Episode 1', '1.2 Episode 2', '1.3 Episode 3', '2.1 Episode 1'])
  const [e1, e2, e3, s2] = body.episodes.map((e: any) => e.id)

  await call('PATCH', `/publisher/episodes/${e3}`, 'pub', { name: 'The Bridge' })
  body = (await call('POST', `/publisher/episodes/${e3}/move`, 'pub', { direction: 'up' })).body
  assert.deepEqual(order(body), ['1.1 Episode 1', '1.2 The Bridge', '1.3 Episode 3', '2.1 Episode 1'])
  assert.equal((await call('POST', `/publisher/episodes/${e1}/move`, 'pub', { direction: 'up' })).body.code, 'CANNOT_MOVE')
  body = (await call('DELETE', `/publisher/episodes/${e1}`, 'pub')).body
  assert.deepEqual(order(body), ['1.1 The Bridge', '1.2 Episode 2', '2.1 Episode 1'])
  await call('DELETE', `/publisher/episodes/${e2}`, 'pub')
  body = (await call('DELETE', `/publisher/episodes/${e3}`, 'pub')).body
  assert.deepEqual(order(body), ['1.1 Episode 1'])
  assert.equal((await call('DELETE', `/publisher/episodes/${s2}`, 'pub')).body.code, 'LAST_EPISODE')
  const movie = await create('movie')
  assert.equal((await call('POST', `/publisher/titles/${movie.title.id}/episodes`, 'pub', { season: 1 })).body.code, 'MOVIE_HAS_ONE_VIDEO')
})

test('posters are converted, and files that are not pictures are refused', async () => {
  const { title } = await create('movie')
  const put = (data: Buffer, type = 'image/png') => call('PUT', `/publisher/titles/${title.id}/poster`, 'pub', data, type)
  assert.equal((await put(Buffer.from('nope'))).body.code, 'BAD_IMAGE')
  assert.equal((await put(clip)).body.code, 'BAD_IMAGE')
  const one = (await put(picture)).body.title.posterUrl
  const file = await call('GET', one, 'viewer')
  assert.equal(file.raw.subarray(0, 2).toString('hex'), 'ffd8')
  const two = (await put(picture)).body.title.posterUrl
  assert.notEqual(one, two)
  assert.equal((await call('GET', one, 'viewer')).status, 404)
  assert.equal(readdirSync(videos.uploadDir).length, 0)
})

test('a movie is private until approved, locked during review, and then live', async () => {
  const { title, episodes } = await create('movie', { name: 'Secret Film' })
  const ep = episodes[0].id
  const search = async () => (await call('GET', '/search?q=secret', 'viewer')).body.items.length
  assert.equal((await submit(title.id)).body.code, 'VIDEO_MISSING')
  await upload(ep)
  assert.equal((await page(title.id)).episodes[0].videoStatus, 'ready')
  assert.equal((await call('POST', `/publisher/titles/${title.id}/submit`, 'pub', { ownsRights: false })).status, 400)
  const sent = (await submit(title.id)).body
  assert.equal(sent.title.status, 'in_review')
  assert.match(sent.title.posterUrl, /^\/posters\//)
  assert.equal((await call('GET', sent.title.posterUrl, 'viewer')).status, 200)

  assert.equal(await search(), 0)
  assert.equal((await call('GET', `/titles/${title.id}`, 'viewer')).status, 404)
  assert.equal((await call('GET', `/titles/${title.id}?preview=true`, 'viewer')).status, 404)
  assert.equal((await call('GET', `/episodes/${ep}/playback`, 'viewer')).status, 404)
  assert.equal((await call('GET', `/titles/${title.id}?preview=true`, 'admin')).body.episodes.length, 1)
  assert.equal((await call('GET', `/titles/${title.id}?preview=true`, 'pub')).status, 200)
  assert.equal((await call('GET', `/titles/${title.id}?preview=true`, 'rival')).status, 404)

  assert.equal((await upload(ep)).body.code, 'EPISODE_LOCKED')
  assert.equal((await call('PATCH', `/publisher/titles/${title.id}`, 'pub', { name: 'Other' })).body.code, 'TITLE_LOCKED')
  assert.equal((await call('DELETE', `/publisher/titles/${title.id}`, 'pub')).body.code, 'TITLE_LOCKED')
  assert.equal((await submit(title.id)).status, 409)

  const review = await reviewOf(title.id)
  assert.equal((await call('POST', `/admin/reviews/${review.id}/approve`, 'pub')).status, 403)
  assert.equal((await call('POST', `/admin/reviews/${review.id}/approve`, 'admin')).status, 204)
  assert.equal((await call('POST', `/admin/reviews/${review.id}/reject`, 'admin', { reason: 'late' })).body.code, 'ALREADY_DECIDED')
  assert.equal(await search(), 1)
  assert.equal((await upload(ep)).body.code, 'EPISODE_LOCKED')
  assert.ok((await kinds('pub')).includes('review_approved'))
  assert.ok((await kinds('admin')).includes('review_new'))
})

test('a rejected title shows why, can be fixed and sent again; a submission can be withdrawn', async () => {
  const { title, episodes } = await create('movie')
  await upload(episodes[0].id)
  await submit(title.id)
  await call('POST', `/admin/reviews/${(await reviewOf(title.id)).id}/reject`, 'admin', { reason: 'Wrong age rating.' })
  const back = await page(title.id)
  assert.deepEqual([back.title.status, back.title.review.reason, back.episodes[0].status], ['rejected', 'Wrong age rating.', 'rejected'])
  assert.equal((await call('PATCH', `/publisher/titles/${title.id}`, 'pub', { ageRating: 'A' })).status, 200)
  assert.equal((await submit(title.id)).status, 200)
  assert.equal((await call('POST', `/publisher/titles/${title.id}/withdraw`, 'pub')).body.title.status, 'draft')
  assert.equal(await reviewOf(title.id), undefined)
  const before = readdirSync(videos.publicDir).length
  assert.equal((await call('DELETE', `/publisher/titles/${title.id}`, 'pub')).status, 204)
  assert.equal(readdirSync(videos.publicDir).length, before - 1)
})

test('a live series gets new episodes through review, without going offline', async () => {
  const { title, episodes } = await create('series', { name: 'Long Road' })
  await upload(episodes[0].id)
  await submit(title.id)
  await call('POST', `/admin/reviews/${(await reviewOf(title.id)).id}/approve`, 'admin')
  await call('PUT', `/watchlist/${title.id}`, 'viewer')
  const visible = async () => (await call('GET', `/titles/${title.id}`, 'viewer')).body.episodes.length
  assert.equal(await visible(), 1)

  assert.equal((await submit(title.id)).body.code, 'NOTHING_TO_REVIEW')
  const added = (await call('POST', `/publisher/titles/${title.id}/episodes`, 'pub', { season: 1 })).body.episodes[1].id
  assert.equal((await call('POST', `/publisher/episodes/${added}/move`, 'pub', { direction: 'up' })).body.code, 'CANNOT_MOVE')
  assert.equal((await call('DELETE', `/publisher/episodes/${episodes[0].id}`, 'pub')).body.code, 'EPISODE_LOCKED')
  await upload(added)
  await call('PATCH', `/publisher/episodes/${added}`, 'pub', { isFree: true })
  assert.equal(await visible(), 1)
  assert.equal((await call('GET', `/episodes/${added}/playback`, 'viewer')).status, 404)
  assert.equal((await submit(title.id)).body.title.status, 'live')
  assert.equal(await visible(), 1)
  const review = await reviewOf(title.id)
  assert.equal(review.episodes.length, 1)
  await call('POST', `/admin/reviews/${review.id}/reject`, 'admin', { reason: 'Too dark.' })
  assert.equal(await visible(), 1)
  await submit(title.id)
  await call('POST', `/admin/reviews/${(await reviewOf(title.id)).id}/approve`, 'admin')
  assert.equal(await visible(), 2)
  assert.deepEqual(await kinds('viewer'), ['new_episode'])
})

test('an upload that finishes after submission is thrown away', async () => {
  const { title, episodes } = await create('movie')
  await upload(episodes[0].id)
  // Submit in the gap between the upload starting and being saved.
  const original = db.tx
  db.tx = (async (fn: any) => {
    db.tx = original
    await submit(title.id)
    return original(fn)
  }) as any
  assert.equal((await upload(episodes[0].id)).body.code, 'EPISODE_LOCKED')
  assert.equal(readdirSync(videos.uploadDir).length, 0)
  assert.equal((await page(title.id)).episodes[0].videoStatus, 'ready')
})
