import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { Accounts } from './account.ts'
import { buildApp } from './app.ts'
import { Billing } from './billing.ts'
import { openDb } from './db.ts'
import { closeMonths } from './earnings.ts'
import { FakeRazorpay } from './fake-razorpay.ts'
import { devVerifier, googleVerifier } from './google.ts'
import { expo, Pusher } from './push.ts'
import { Razorpay } from './razorpay.ts'
import { addSampleCovers, addSamplePlans, addSampleTitles, addSampleVideos } from './sample.ts'
import { VideoStore } from './video.ts'

const env = process.env
const production = env.NODE_ENV === 'production'
const devLogin = env.DEV_LOGIN === 'true'

if (production && devLogin) throw new Error('DEV_LOGIN lets anyone sign in as anyone. It cannot be used in production.')
if (production && !env.DATABASE_URL) throw new Error('DATABASE_URL is required in production.')
if (production && !env.MEDIA_SECRET) throw new Error('MEDIA_SECRET is required in production.')
if (!env.RAZORPAY_KEY_ID !== !env.RAZORPAY_KEY_SECRET) throw new Error('Set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither.')
if (!devLogin && !env.GOOGLE_WEB_CLIENT_ID) throw new Error('Set GOOGLE_WEB_CLIENT_ID, or DEV_LOGIN=true for local development.')

const db = await openDb({ url: env.DATABASE_URL || undefined, dir: env.DATA_DIR || 'data/db' })
if (devLogin) await addSampleTitles(db)
if (devLogin) await addSamplePlans(db)
const videos = new VideoStore(db, env.MEDIA_DIR || 'data/media')
if (devLogin) await mkdir(videos.posterDir, { recursive: true })
if (devLogin) await addSampleCovers(db, videos)
await videos.start()
// Without keys, local development uses a stand-in, so buying a plan can be tried without an account.
const fake = devLogin && !env.RAZORPAY_KEY_ID ? new FakeRazorpay(`${env.DATA_DIR || 'data/db'}-razorpay.json`) : null
const billing = new Billing({
  db,
  fake,
  razorpay: fake
    ? new Razorpay(fake)
    : env.RAZORPAY_KEY_ID
      ? new Razorpay({ keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET! })
      : null,
  webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
})
await billing.start()
const accounts = new Accounts({ db, videos, billing })
const app = await buildApp({
  allowAnyOrigin: devLogin,
  db,
  videos,
  billing,
  accounts,
  // Without a fixed secret, links simply stop working when the server restarts.
  mediaSecret: env.MEDIA_SECRET || randomBytes(32).toString('hex'),
  verifyGoogle: devLogin ? devVerifier : googleVerifier(env.GOOGLE_WEB_CLIENT_ID!),
  adminEmails: (env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim()).filter(Boolean),
  googleClientId: env.GOOGLE_WEB_CLIENT_ID || undefined,
  supportEmail: env.SUPPORT_EMAIL || undefined,
  logger: true,
})
if (devLogin) app.log.warn('DEV_LOGIN is on: anyone who can reach this server can sign in as anyone.')

if (fake) app.log.warn('No Razorpay keys: payments are practice only.')
if (billing.razorpay && !fake && !billing.webhooksReady) app.log.warn('RAZORPAY_WEBHOOK_SECRET is not set: renewals and refunds are noticed up to an hour late.')

// Nothing is sent until somebody allows notifications on a phone.
const pusher = new Pusher({ db, ask: expo(env.EXPO_ACCESS_TOKEN || undefined), onError: (err) => app.log.error(err) })

async function hourly() {
  await billing.tick((err) => app.log.error(err))
  await closeMonths(db)
  // After closing, because deleted accounts wait for that.
  await accounts.tick((err) => app.log.error(err))
}
const timer = setInterval(() => hourly().catch((err) => app.log.error(err)), 3600_000)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(timer)
    await app.close()
    await pusher.stop()
    await videos.stop()
    await db.close()
    process.exit(0)
  })
}

await app.listen({ port: Number(env.PORT || 4000), host: env.HOST || '127.0.0.1' })

pusher.start()
if (devLogin) addSampleVideos(db, videos).catch((err) => app.log.error(err, 'could not make sample videos'))
hourly().catch((err) => app.log.error(err))
