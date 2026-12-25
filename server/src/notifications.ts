import type { Query } from './db.ts'

export interface Notice {
  userId: string
  /** Unique per event, so a repeated event never notifies twice. */
  eventKey: string
  kind: string
  title: string
  body: string
  data?: Record<string, unknown>
  /** Sends the push to this phone instead of the one in use. Null: no push. */
  pushTo?: string | null
}

/** These stay in the inbox. Everything else also shows on the phone. */
const INBOX_ONLY = new Set(['report_handled'])

export async function notify(query: Query, n: Notice) {
  const push = n.pushTo !== null && !INBOX_ONLY.has(n.kind)
  await query(
    `INSERT INTO notifications (user_id, event_key, kind, title, body, data, push_status, push_to)
     SELECT id, $2, $3, $4, $5, $6::jsonb, $7, $8 FROM users WHERE id = $1 AND deleted_at IS NULL
     ON CONFLICT (user_id, event_key) DO NOTHING`,
    [n.userId, n.eventKey, n.kind, n.title, n.body, JSON.stringify(n.data ?? {}), push ? 'waiting' : 'none', n.pushTo ?? null],
  )
}

export async function notifyAdmins(query: Query, n: Omit<Notice, 'userId'>) {
  const admins = await query(`SELECT id FROM users WHERE role = 'admin' AND banned_at IS NULL AND deleted_at IS NULL`)
  for (const admin of admins) await notify(query, { ...n, userId: admin.id })
}
