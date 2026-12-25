import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { after, before, beforeEach, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { devVerifier } from '../src/google.ts'
import { notify } from '../src/notifications.ts'
import { Pusher } from '../src/push.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let app: Awaited<ReturnType<typeof buildApp>>
let pusher: Pusher
let sent: any[] = []
let errors: string[] = []
let tickets = 0
let key = 0
/** What the pretend Expo answers. */
let onSend: (messages: any[]) => any
let onResults: (ids: string[]) => any
const accept = (messages: any[]) => ({ status: 200, body: { data: messages.map(() => ({ status: 'ok', id: `ticket-${++tickets}` })) } })

const phone = (name: string) => `ExponentPushToken[${name}]`
async function login(who: string) {
  const res = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: `dev:${who}@test.dev`, deviceName: 'Pixel' }, remoteAddress: `10.0.0.${++key % 250}` })
  const { token, user } = res.json()
  return { token: token as string, id: user.id as string }
}
const register = async (token: string, to: string | null) =>
  (await app.inject({ method: 'PUT', url: '/me/push-token', payload: { token: to }, headers: { authorization: `Bearer ${token}` } })).statusCode
const tell = (userId: string, extra: Partial<Parameters<typeof notify>[1]> = {}) =>
  notify(db.query, { userId, eventKey: `test:${++key}`, kind: 'payment_received', title: 'Hello', body: 'World', ...extra })
const status = async () => (await db.query('SELECT push_status AS s, push_tries AS tries, push_to AS "to" FROM notifications ORDER BY id DESC LIMIT 1'))[0]!
const hurry = () => db.query(`UPDATE notifications SET push_at = now() WHERE push_status IN ('waiting', 'sent')`)

before(async () => {
  db = await openDb()
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos: new VideoStore(db, tmpdir()), mediaSecret: 'test' })
  pusher = new Pusher({
    db,
    onError: (err) => errors.push(String(err)),
    ask: async (what, body: any) => {
      if (what === 'getReceipts') return onResults(body.ids)
      const answer = onSend(body)
      if (answer.status === 200) sent.push(...body)
      return answer
    },
  })
})
beforeEach(async () => {
  await db.query('DELETE FROM users')
  sent = []
  errors = []
  onSend = accept
  onResults = (ids) => ({ status: 200, body: { data: Object.fromEntries(ids.map((id) => [id, { status: 'ok' }])) } })
})
after(async () => {
  await app.close()
  await db.close()
})

test('a notification reaches the phone once, with what the app needs to open the right screen', async () => {
  const ann = await login('ann')
  assert.equal(await register(ann.token, phone('a')), 204)
  await tell(ann.id, { kind: 'title_banned', data: { titleId: 'abc' } })
  await pusher.run()
  await pusher.run()
  assert.equal(sent.length, 1)
  const { to, title, body, data, channelId } = sent[0]
  assert.deepEqual({ to, title, body, data, channelId }, { to: phone('a'), title: 'Hello', body: 'World', data: { titleId: 'abc', kind: 'title_banned' }, channelId: 'account' })
  assert.equal((await status()).s, 'sent')
  await hurry()
  await pusher.run()
  assert.deepEqual(await status(), { s: 'done', tries: 0, to: null })
  assert.deepEqual(errors, [])
})

test('without a phone, or when it is only for the inbox, nothing is sent then or later', async () => {
  const ann = await login('ann')
  await tell(ann.id)
  await pusher.run()
  assert.equal((await status()).s, 'none')
  await register(ann.token, phone('a'))
  await tell(ann.id, { kind: 'report_handled' })
  await pusher.run()
  assert.equal(sent.length, 0)
})

test('new episodes can be switched off, and nothing else goes with them', async () => {
  const ann = await login('ann')
  await register(ann.token, phone('a'))
  const auth = { authorization: `Bearer ${ann.token}` }
  assert.equal((await app.inject({ url: '/me', headers: auth })).json().settings.newEpisodes, true)
  assert.equal((await app.inject({ method: 'PATCH', url: '/me/settings', payload: { newEpisodes: false }, headers: auth })).statusCode, 204)
  assert.equal((await app.inject({ url: '/me', headers: auth })).json().settings.newEpisodes, false)
  await tell(ann.id, { kind: 'new_episode' })
  await tell(ann.id)
  await pusher.run()
  assert.deepEqual(sent.map((m) => m.data.kind), ['payment_received'])
  await app.inject({ method: 'PATCH', url: '/me/settings', payload: { newEpisodes: true }, headers: auth })
  await tell(ann.id, { kind: 'new_episode' })
  await pusher.run()
  assert.equal(sent[1].channelId, 'episodes')
})

test('a login elsewhere is told to the old phone, and everything after goes to the new one', async () => {
  const old = await login('ann')
  await register(old.token, phone('old'))
  const now = await login('ann')
  await register(now.token, phone('new'))
  await pusher.run()
  assert.deepEqual(sent.map((m) => [m.to, m.title]), [[phone('old'), 'New sign-in']])
  await tell(now.id)
  await pusher.run()
  assert.equal(sent[1].to, phone('new'))
  assert.equal(await register(old.token, phone('old')), 401)
})

test('one phone, two accounts: only the last to sign in gets messages', async () => {
  const ann = await login('ann')
  const ben = await login('ben')
  // Ann signed out while offline, so the server still thinks she is there.
  await register(ann.token, phone('shared'))
  await register(ben.token, phone('shared'))
  await tell(ann.id)
  await tell(ben.id, { title: 'For Ben' })
  await pusher.run()
  assert.deepEqual(sent.map((m) => m.title), ['For Ben'])
  await app.inject({ method: 'POST', url: '/auth/logout', headers: { authorization: `Bearer ${ben.token}` } })
  await tell(ben.id)
  await pusher.run()
  assert.equal(sent.length, 1)
})

test('only real Expo addresses are accepted', async () => {
  const ann = await login('ann')
  for (const bad of ['https://evil.example', 'ExponentPushToken[]', 'ExponentPushToken[a] x', '']) assert.equal(await register(ann.token, bad), 400, bad)
  assert.equal(await register(ann.token, null), 204)
})

test('when Expo is down or busy, it tries again later, and gives up after a day', async () => {
  const ann = await login('ann')
  await register(ann.token, phone('a'))
  await tell(ann.id)
  onSend = () => { throw new Error('no internet') }
  await pusher.run()
  assert.equal((await status()).tries, 1)
  await pusher.run()
  assert.equal((await status()).tries, 1, 'not at once')
  onSend = () => ({ status: 429, body: { errors: [{ code: 'TOO_MANY_REQUESTS' }] } })
  await hurry()
  await pusher.run()
  assert.deepEqual([(await status()).s, (await status()).tries], ['waiting', 2])
  onSend = accept
  await hurry()
  await pusher.run()
  assert.equal(sent.length, 1)

  await tell(ann.id)
  await db.query(`UPDATE notifications SET created_at = now() - interval '25 hours' WHERE push_status = 'waiting'`)
  await pusher.run()
  assert.equal(sent.length, 1)
  assert.equal((await status()).s, 'none')
})

test('one message Expo refuses does not hold back the others', async () => {
  const ann = await login('ann')
  await register(ann.token, phone('a'))
  await tell(ann.id, { title: 'Good 1' })
  await tell(ann.id, { title: 'Bad' })
  await tell(ann.id, { title: 'Good 2' })
  onSend = (messages) => (messages.some((m) => m.title === 'Bad') ? { status: 400, body: { errors: [{ code: 'VALIDATION_ERROR' }] } } : accept(messages))
  await pusher.run()
  assert.deepEqual(sent.map((m) => m.title), ['Good 1', 'Good 2'])
  assert.deepEqual((await db.query(`SELECT title FROM notifications WHERE push_status = 'failed'`)).map((n) => n.title), ['Bad'])
  assert.equal(errors.length, 1)
})

test('a phone that removed the app is forgotten, whether Expo says so at once or later', async () => {
  const gone = { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
  const token = async () => (await db.query('SELECT push_token FROM sessions WHERE ended_at IS NULL'))[0]!.push_token
  const ann = await login('ann')
  await register(ann.token, phone('a'))
  await tell(ann.id)
  onSend = () => ({ status: 200, body: { data: [gone] } })
  await pusher.run()
  assert.deepEqual([await token(), (await status()).s], [null, 'failed'])

  await register(ann.token, phone('b'))
  await tell(ann.id)
  onSend = accept
  onResults = (ids) => ({ status: 200, body: { data: { [ids[0]!]: gone } } })
  await pusher.run()
  await hurry()
  await pusher.run()
  assert.deepEqual([await token(), (await status()).s], [null, 'failed'])
  assert.deepEqual(errors, [])
})

test('results that are late are asked for again, and setup problems are logged', async () => {
  const ann = await login('ann')
  await register(ann.token, phone('a'))
  await tell(ann.id)
  await pusher.run()
  onResults = () => ({ status: 200, body: { data: {} } })
  await hurry()
  await pusher.run()
  assert.equal((await status()).s, 'sent')
  onResults = (ids) => ({ status: 200, body: { data: { [ids[0]!]: { status: 'error', message: 'bad key', details: { error: 'InvalidCredentials' } } } } })
  await hurry()
  await pusher.run()
  assert.equal((await status()).s, 'failed')
  assert.match(errors[0]!, /InvalidCredentials bad key/)
})

test('more than a hundred messages go out in several requests', async () => {
  const ann = await login('ann')
  await register(ann.token, phone('a'))
  await db.query(`INSERT INTO notifications (user_id, event_key, kind, title, body) SELECT $1, 'bulk:' || i, 'new_episode', 'n', 'b' FROM generate_series(1, 230) i`, [ann.id])
  const sizes: number[] = []
  onSend = (messages) => { sizes.push(messages.length); return accept(messages) }
  await pusher.run()
  assert.deepEqual(sizes, [100, 100, 30])
})
