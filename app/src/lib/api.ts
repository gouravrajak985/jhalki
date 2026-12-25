import { API_URL } from './config'
import { sendFile } from './send-file'

export type Role = 'user' | 'publisher' | 'admin'
export interface User {
  id: string
  email: string
  name: string
  photoUrl: string | null
  role: Role
}
export interface Card {
  id: string
  kind: 'movie' | 'series'
  name: string
  genre: string
  language: string
  ageRating: string
  posterUrl: string | null
  posterColors: [string, string]
  /** Set in the Continue watching row. */
  resume?: { episodeId: string; season: number; number: number; progress: number }
}
export interface Home {
  featured: (Card & { synopsis: string })[]
  rows: { id: string; name: string; items: Card[] }[]
}
export interface Episode {
  id: string
  season: number
  number: number
  name: string
  durationMs: number
  isFree: boolean
}
export interface TitlePage {
  title: Omit<Card, 'resume'> & { synopsis: string; publisherId: string; publisherName: string; publishedAt: string; inWatchlist: boolean; resume: { episodeId: string; positionMs: number } | null }
  episodes: Episode[]
  more: Card[]
}
export interface Previews {
  perSecond: number
  columns: number
  rows: number
  width: number
  height: number
  count: number
  sheets: string[]
}
export interface Playback {
  url: string
  posterUrl: string
  durationMs: number
  previews: Previews
}
export interface Notice {
  id: number
  kind: string
  title: string
  body: string
  data: { titleId?: string; reviewId?: string; applicationId?: string; userId?: string }
  /** The title it is about, when there is one. */
  art: Pick<Card, 'name' | 'posterUrl' | 'posterColors'> | null
  read: boolean
  createdAt: string
}

export class ApiError extends Error {
  constructor(
    /** 0 means the server could not be reached. */
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

let token: string | null = null
let onSessionEnded: (message: string) => void = () => {}
export const setToken = (value: string | null) => {
  token = value
}
export const setSessionEndedHandler = (handler: typeof onSessionEnded) => {
  onSessionEnded = handler
}

export interface LocalFile {
  uri: string
  type: string
  /** Browser preview only. */
  webFile?: Blob
}
export type SendFile = (
  url: string,
  file: LocalFile,
  headers: Record<string, string>,
  onProgress: (fraction: number) => void,
) => Promise<{ status: number; body: string }>

const OFFLINE = () => new ApiError(0, 'OFFLINE', 'Could not connect. Check your internet and try again.')

export async function apiUpload<T = void>(path: string, file: LocalFile, onProgress: (fraction: number) => void = () => {}): Promise<T> {
  const usedToken = token
  let result: { status: number; body: string }
  try {
    result = await sendFile(API_URL + path, file, { authorization: `Bearer ${usedToken}` }, onProgress)
  } catch {
    throw OFFLINE()
  }
  return read<T>(result.status, result.body, usedToken)
}

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<T> {
  const usedToken = token
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 15_000)
  let res: Response
  let text: string
  try {
    res = await fetch(API_URL + path, {
      method,
      signal: abort.signal,
      headers: {
        ...(usedToken ? { authorization: `Bearer ${usedToken}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    text = await res.text()
  } catch {
    throw OFFLINE()
  } finally {
    clearTimeout(timer)
  }
  return read<T>(res.status, text, usedToken)
}

function read<T>(status: number, text: string, usedToken: string | null): T {
  let data: any
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    data = undefined
  }
  if (status >= 200 && status < 300) return data as T
  const error = new ApiError(status, data?.code ?? 'SERVER_ERROR', data?.message ?? 'Something went wrong. Please try again.')
  // Ignore late replies that belong to an earlier session.
  if (status === 401 && usedToken && usedToken === token) onSessionEnded(error.message)
  throw error
}
