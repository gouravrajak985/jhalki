import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { openDb, type Db } from '../src/db.ts'
import { devVerifier, googleVerifier } from '../src/google.ts'
import { notify } from '../src/notifications.ts'
import { VideoStore } from '../src/video.ts'

let db: Db
let app: Awaited<ReturnType<typeof buildApp>>

before(async () => {
  db = await openDb()
  app = await buildApp({ db, billing: new Billing({ db }), verifyGoogle: devVerifier, videos: new VideoStore(db, tmpdir()), mediaSecret: 'test', adminEmails: ['Owner@test.dev'] })
})
after(async () => {
  await app.close()
  await db.close()
})

let ip = 0
async function call(method: 'GET' | 'POST', url: string, token?: string, payload?: object) {
  const res = await app.inject({
    method,
    url,
    payload,
    remoteAddress: `10.0.${ip >> 8}.${ip++ & 255}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
async function login(name: string, deviceName?: string) {
  const res = await call('POST', '/auth/google', undefined, { idToken: `dev:${name}@test.dev`, deviceName })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body as { token: string; user: { id: string; role: string } }
}

test('login creates a normal user and /me returns it', async () => {
  const a = await login('asha')
  assert.equal(a.user.role, 'user')
  const me = await call('GET', '/me', a.token)
  assert.equal(me.status, 200)
  assert.equal(me.body.user.email, 'asha@test.dev')
})

test('bad Google token, missing token and made-up token are refused', async () => {
  assert.equal((await call('POST', '/auth/google', undefined, { idToken: 'nope' })).body.code, 'GOOGLE_SIGN_IN_FAILED')
  assert.equal((await call('GET', '/me')).status, 401)
  assert.equal((await call('GET', '/me', 'made-up')).status, 401)
  assert.equal(await googleVerifier('client-id')('not.a.token'), null)
})

test('a new login signs out the old device and tells the user', async () => {
  const first = await login('ravi', 'Old phone')
  const second = await login('ravi', 'New phone')
  assert.equal(first.user.id, second.user.id)
  const old = await call('GET', '/me', first.token)
  assert.equal(old.status, 401)
  assert.equal(old.body.code, 'SESSION_REPLACED')
  const inbox = await call('GET', '/notifications', second.token)
  assert.equal(inbox.body.items.length, 1)
  assert.match(inbox.body.items[0].body, /New phone/)
})

test('many logins at once leave exactly one working session', async () => {
  const all = await Promise.all(Array.from({ length: 10 }, () => login('race')))
  const statuses = await Promise.all(all.map(async (s) => (await call('GET', '/me', s.token)).status))
  assert.equal(statuses.filter((s) => s === 200).length, 1)
})

test('logout and expiry end the session', async () => {
  const a = await login('meena')
  assert.equal((await call('POST', '/auth/logout', a.token)).status, 204)
  assert.equal((await call('GET', '/me', a.token)).body.code, 'SESSION_ENDED')
  const b = await login('meena')
  await db.query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [b.user.id])
  assert.equal((await call('GET', '/me', b.token)).status, 401)
  await login('meena')
})

test('only admins reach admin routes, and the owner email is admin', async () => {
  const user = await login('plain')
  assert.equal((await call('GET', '/admin/users', user.token)).status, 403)
  assert.equal((await call('POST', `/admin/users/${user.user.id}/role`, user.token, { role: 'admin' })).status, 403)
  const owner = await login('owner')
  assert.equal(owner.user.role, 'admin')
  const found = await call('GET', '/admin/users?q=PLAIN', owner.token)
  assert.deepEqual(found.body.items.map((u: any) => u.email), ['plain@test.dev'])
})

test('role change works at once, is recorded, and notifies once', async () => {
  const owner = await login('owner')
  const u = await login('pub')
  const url = `/admin/users/${u.user.id}/role`
  assert.equal((await call('POST', url, owner.token, { role: 'publisher' })).body.user.role, 'publisher')
  assert.equal((await call('POST', url, owner.token, { role: 'publisher' })).status, 200)
  assert.equal((await call('POST', url, owner.token, { role: 'boss' })).status, 400)
  const me = await call('GET', '/me', u.token)
  assert.equal(me.body.user.role, 'publisher')
  assert.equal(me.body.unreadNotifications, 1)
  assert.equal((await db.query('SELECT 1 FROM admin_actions WHERE target_user_id = $1', [u.user.id])).length, 1)
  assert.equal((await login('pub')).user.role, 'publisher')
})

test('ban signs the user out and blocks login until unbanned', async () => {
  const owner = await login('owner')
  const u = await login('bad')
  const url = `/admin/users/${u.user.id}`
  assert.equal((await call('POST', `${url}/ban`, owner.token, {})).status, 400)
  assert.equal((await call('POST', `${url}/ban`, owner.token, { reason: 'Uploaded pirated film' })).status, 204)
  assert.equal((await call('GET', '/me', u.token)).body.code, 'ACCOUNT_BANNED')
  const again = await call('POST', '/auth/google', undefined, { idToken: 'dev:bad@test.dev' })
  assert.equal(again.status, 403)
  assert.match(again.body.message, /pirated film/)
  assert.equal((await call('POST', `${url}/unban`, owner.token)).status, 204)
  await login('bad')
})

test('admins cannot change themselves, the owner, or ban another admin', async () => {
  const owner = await login('owner')
  const second = await login('second')
  await call('POST', `/admin/users/${second.user.id}/role`, owner.token, { role: 'admin' })
  const ban = { reason: 'testing' }
  assert.equal((await call('POST', `/admin/users/${owner.user.id}/role`, owner.token, { role: 'user' })).body.code, 'CANNOT_CHANGE_SELF')
  assert.equal((await call('POST', `/admin/users/${owner.user.id}/ban`, second.token, ban)).body.code, 'OWNER_ACCOUNT')
  assert.equal((await call('POST', `/admin/users/${second.user.id}/ban`, owner.token, ban)).body.code, 'TARGET_IS_ADMIN')
})

test('inbox: no duplicates, pages, mark read, and private to its user', async () => {
  const a = await login('inbox')
  const b = await login('other')
  for (const key of ['e1', 'e2', 'e2', 'e3']) {
    await notify(db.query, { userId: a.user.id, eventKey: key, kind: 'test', title: key, body: key })
  }
  const page1 = await call('GET', '/notifications?limit=2', a.token)
  assert.deepEqual(page1.body.items.map((n: any) => n.title), ['e3', 'e2'])
  const page2 = await call('GET', `/notifications?limit=2&before=${page1.body.nextBefore}`, a.token)
  assert.deepEqual(page2.body.items.map((n: any) => n.title), ['e1'])
  assert.equal(page2.body.nextBefore, null)
  assert.equal((await call('GET', '/notifications', b.token)).body.items.length, 0)
  await call('POST', '/notifications/read', b.token)
  assert.equal((await call('GET', '/me', a.token)).body.unreadNotifications, 3)
  await call('POST', '/notifications/read', a.token)
  assert.equal((await call('GET', '/me', a.token)).body.unreadNotifications, 0)
})

test('login attempts are rate limited', async () => {
  const codes: number[] = []
  for (let i = 0; i < 21; i++) {
    const res = await app.inject({ method: 'POST', url: '/auth/google', remoteAddress: '9.9.9.9', payload: { idToken: 'x' } })
    codes.push(res.statusCode)
  }
  assert.equal(codes.at(-2), 401)
  assert.equal(codes.at(-1), 429)
})
