import type { Db, Row } from './db.ts'

/** Calls Expo's push service, which passes messages on to Google and Apple. */
export type AskExpo = (what: 'send' | 'getReceipts', body: unknown) => Promise<{ status: number; body: any }>

export function expo(accessToken?: string): AskExpo {
  return async (what, body) => {
    const res = await fetch(`https://exp.host/--/api/v2/push/${what}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
}

const LOOK_EVERY_MS = 3000
/** Expo's limits per request. */
const MAX_MESSAGES = 100
const MAX_RESULTS = 1000

const message = (n: Row) => ({
  to: n.token,
  title: n.title,
  body: n.body,
  // What the app needs to open the right screen.
  data: { ...n.data, kind: n.kind },
  sound: 'default',
  priority: 'high',
  // The app creates both channels, so each can be switched off in Android's settings.
  channelId: n.kind === 'new_episode' ? 'episodes' : 'account',
  // If one is ever sent twice, the second takes the place of the first.
  tag: `n${n.id}`,
  ttl: 24 * 3600,
})

/**
 * Sends notifications to phones. The notifications table is the queue: saving one is all the rest of the server does,
 * so a push that fails can never hold up an approval or a payment. Assumes this is the only server sending.
 */
export class Pusher {
  readonly #db: Db
  readonly #ask: AskExpo
  readonly #onError: (err: unknown) => void
  #timer: NodeJS.Timeout | null = null
  #running: Promise<void> | null = null

  constructor(o: { db: Db; ask: AskExpo; onError: (err: unknown) => void }) {
    this.#db = o.db
    this.#ask = o.ask
    this.#onError = o.onError
  }

  start() {
    this.#timer = setInterval(() => void this.run(), LOOK_EVERY_MS)
  }

  async stop() {
    if (this.#timer) clearInterval(this.#timer)
    await this.#running
  }

  /** Sends what is waiting and collects results. Never throws. */
  run() {
    this.#running ??= (async () => {
      try {
        while (await this.#send());
        while (await this.#collect());
      } catch (err) {
        this.#onError(err)
      }
    })().finally(() => {
      this.#running = null
    })
    return this.#running
  }

  async #send() {
    const rows = await this.#db.query(
      `SELECT n.id::int AS id, n.kind, n.title, n.body, n.data, coalesce(n.push_to, s.push_token) AS token,
         n.created_at < now() - interval '1 day' AS old, n.kind = 'new_episode' AND NOT u.push_new_episodes AS unwanted
       FROM notifications n JOIN users u ON u.id = n.user_id
         LEFT JOIN sessions s ON s.user_id = n.user_id AND s.ended_at IS NULL AND s.expires_at > now()
       WHERE n.push_status = 'waiting' AND n.push_at <= now() ORDER BY n.id LIMIT ${MAX_MESSAGES}`,
    )
    const sendable = rows.filter((n) => n.token && !n.old && !n.unwanted)
    const rest = rows.filter((n) => !sendable.includes(n)).map((n) => n.id)
    // Not kept for later: nobody wants a week of messages at once when they allow notifications.
    if (rest.length) await this.#db.query(`UPDATE notifications SET push_status = 'none', push_to = NULL WHERE id = ANY($1::bigint[])`, [rest])
    if (sendable.length) await this.#deliver(sendable)
    return rows.length === MAX_MESSAGES
  }

  async #deliver(rows: Row[]) {
    let res: Awaited<ReturnType<AskExpo>>
    try {
      res = await this.#ask('send', rows.map(message))
    } catch (err) {
      this.#onError(err)
      return this.#later(rows)
    }
    if (res.status === 200 && Array.isArray(res.body?.data)) {
      for (const [i, n] of rows.entries()) {
        const ticket = res.body.data[i]
        if (ticket?.status === 'ok') {
          await this.#db.query(
            `UPDATE notifications SET push_status = 'sent', push_ticket = $2, push_to = $3, push_at = now() + interval '15 minutes' WHERE id = $1`,
            [n.id, ticket.id, n.token],
          )
        } else await this.#failed(n, ticket)
      }
      return
    }
    const error = new Error(`Expo refused push messages: ${res.status} ${JSON.stringify(res.body?.errors ?? res.body)}`)
    // Busy, broken, or our access token is wrong. The messages themselves are fine.
    if (res.status === 429 || res.status >= 500 || res.status === 401 || res.status === 403) {
      this.#onError(error)
      return this.#later(rows)
    }
    // One bad message makes Expo refuse all of them, so find it.
    if (rows.length > 1) {
      for (const n of rows) await this.#deliver([n])
      return
    }
    this.#onError(error)
    await this.#db.query(`UPDATE notifications SET push_status = 'failed', push_to = NULL WHERE id = $1`, [rows[0]!.id])
  }

  /** Waits longer after every try: 30 seconds, a minute, two, up to an hour. After a day it is old news. */
  #later(rows: Row[]) {
    return this.#db.query(
      `UPDATE notifications SET push_status = 'waiting', push_ticket = NULL, push_tries = push_tries + 1,
         push_at = now() + least(interval '1 hour', interval '30 seconds' * power(2, least(push_tries, 10))) WHERE id = ANY($1::bigint[])`,
      [rows.map((n) => n.id)],
    )
  }

  async #failed(n: Row, result: any) {
    const reason = result?.details?.error
    if (reason === 'MessageRateExceeded') return void (await this.#later([n]))
    // The app was removed, or notifications were switched off for good.
    if (reason === 'DeviceNotRegistered') await this.#db.query('UPDATE sessions SET push_token = NULL WHERE push_token = $1', [n.token])
    else this.#onError(new Error(`Push message ${n.id} was not delivered: ${reason ?? ''} ${result?.message ?? 'no answer'}`))
    await this.#db.query(`UPDATE notifications SET push_status = 'failed', push_to = NULL, push_ticket = NULL WHERE id = $1`, [n.id])
  }

  /** Expo knows after a while whether a message reached Google or Apple, and forgets after a day. */
  async #collect() {
    const rows = await this.#db.query(
      `SELECT id::int AS id, push_ticket AS ticket, push_to AS token, created_at < now() - interval '1 day' AS old
       FROM notifications WHERE push_status = 'sent' AND push_at <= now() ORDER BY push_at LIMIT ${MAX_RESULTS}`,
    )
    if (!rows.length) return false
    const postpone = (ids: number[]) => this.#db.query(`UPDATE notifications SET push_at = now() + interval '15 minutes' WHERE id = ANY($1::bigint[])`, [ids])
    let results: Record<string, any> | undefined
    try {
      const res = await this.#ask('getReceipts', { ids: rows.map((n) => n.ticket) })
      results = res.status === 200 ? res.body?.data : undefined
      if (!results) this.#onError(new Error(`Expo did not give push results: ${res.status}`))
    } catch (err) {
      this.#onError(err)
    }
    if (!results) {
      await postpone(rows.map((n) => n.id))
      return false
    }
    const done: number[] = []
    const unknown: number[] = []
    for (const n of rows) {
      const result = results[n.ticket]
      if (result?.status === 'error') await this.#failed(n, result)
      else if (result?.status === 'ok' || n.old) done.push(n.id)
      else unknown.push(n.id)
    }
    if (done.length) await this.#db.query(`UPDATE notifications SET push_status = 'done', push_to = NULL, push_ticket = NULL WHERE id = ANY($1::bigint[])`, [done])
    if (unknown.length) await postpone(unknown)
    return rows.length === MAX_RESULTS
  }
}
