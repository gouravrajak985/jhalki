import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import * as ImagePicker from 'expo-image-picker'
import { useSyncExternalStore } from 'react'
import { api, apiUpload, type Card, type LocalFile } from './api'

export const GENRES = ['Action', 'Comedy', 'Drama', 'Horror', 'Romance', 'Thriller', 'Family', 'Documentary']
export const LANGUAGES = ['Hindi', 'English', 'Bengali', 'Gujarati', 'Kannada', 'Malayalam', 'Marathi', 'Punjabi', 'Tamil', 'Telugu']
export const AGE_RATINGS = ['U', 'U/A 7+', 'U/A 13+', 'U/A 16+', 'A']

type TitleStatus = 'draft' | 'in_review' | 'live' | 'rejected' | 'unpublished' | 'banned'
export interface StudioTitle extends Card {
  synopsis: string
  status: TitleStatus
  /** Set when an admin took it down. */
  statusReason: string | null
  review: { status: 'pending' | 'approved' | 'rejected' | 'withdrawn'; reason: string | null } | null
}
export interface StudioEpisode {
  id: string
  season: number
  number: number
  name: string
  isFree: boolean
  status: 'draft' | 'in_review' | 'live' | 'rejected'
  durationMs: number | null
  hasVideo: boolean
  videoStatus: 'queued' | 'processing' | 'ready' | 'failed' | null
  videoError: string | null
}
export interface StudioPage {
  title: StudioTitle
  episodes: StudioEpisode[]
}
export interface TitleDetails {
  name: string
  synopsis: string
  genre: string
  language: string
  ageRating: string
}
export interface Application {
  id: string
  platform: 'instagram' | 'youtube'
  pageUrl: string
  status: 'pending' | 'accepted' | 'rejected'
  reason: string | null
}

export const canEdit = (status: string) => status === 'draft' || status === 'rejected'
export const isConverting = (e: StudioEpisode) => e.videoStatus === 'queued' || e.videoStatus === 'processing'

export const useApplication = () =>
  useQuery({
    queryKey: ['application'],
    queryFn: () => api<{ code: string; application: Application | null }>('GET', '/publisher/application'),
  })

export const useStudioTitles = () =>
  useQuery({
    queryKey: ['studio'],
    queryFn: () =>
      api<{ items: (StudioTitle & { episodeCount: number; inReviewCount: number })[]; termsAccepted: boolean }>('GET', '/publisher/titles'),
  })

const pageKey = (id: string) => ['studio', id]

export const useStudioPage = (id: string) =>
  useQuery({
    queryKey: pageKey(id),
    queryFn: () => api<StudioPage>('GET', `/publisher/titles/${id}`),
    // Follow a conversion until it is done.
    refetchInterval: (q) => (q.state.data?.episodes.some(isConverting) ? 2000 : false),
  })

/** Runs a change that answers with the updated title page. */
export function useStudioChange(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (change: () => Promise<StudioPage>) => change(),
    onSuccess: (page) => {
      client.setQueryData(pageKey(id), page)
      client.invalidateQueries({ queryKey: ['studio'], exact: true })
    },
    onError: () => client.invalidateQueries({ queryKey: pageKey(id) }),
  })
}

// ---- Uploads. Kept outside the screens, so leaving a screen does not stop them. ----

interface Upload {
  progress: number
  error: string | null
}
let uploads: Record<string, Upload> = {}
const listeners = new Set<() => void>()
function setUpload(episodeId: string, upload: Upload | null) {
  const { [episodeId]: _old, ...rest } = uploads
  uploads = upload ? { ...rest, [episodeId]: upload } : rest
  listeners.forEach((l) => l())
}
export const useUploads = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => uploads,
    () => uploads,
  )

const toFile = (a: ImagePicker.ImagePickerAsset, kind: 'video' | 'image', fallback: string): LocalFile => ({
  uri: a.uri,
  type: a.mimeType?.startsWith(`${kind}/`) ? a.mimeType : fallback,
  webFile: a.file,
})

export async function pickAndUploadVideo(client: QueryClient, titleId: string, episodeId: string) {
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] })
  if (picked.canceled || !picked.assets[0]) return
  const asset = picked.assets[0]
  // Quick answers before a long upload. The server checks again.
  if (asset.duration && asset.duration > 60_500) {
    return setUpload(episodeId, { progress: 0, error: `This video is ${Math.ceil(asset.duration / 1000)} seconds long. The limit is 60 seconds.` })
  }
  setUpload(episodeId, { progress: 0, error: null })
  try {
    let shown = 0
    await apiUpload(`/publisher/episodes/${episodeId}/video`, toFile(asset, 'video', 'video/mp4'), (progress) => {
      // Whole percents only, to avoid redrawing hundreds of times a second.
      if (progress - shown >= 0.01) setUpload(episodeId, { progress: (shown = progress), error: null })
    })
    await client.invalidateQueries({ queryKey: pageKey(titleId) })
    setUpload(episodeId, null)
  } catch (e) {
    setUpload(episodeId, { progress: 0, error: (e as Error).message })
  }
}

/** Returns null when the user picks nothing. */
export async function pickPoster(titleId: string): Promise<StudioPage | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [3, 4], quality: 0.9 })
  if (picked.canceled || !picked.assets[0]) return null
  return apiUpload<StudioPage>(`/publisher/titles/${titleId}/poster`, toFile(picked.assets[0], 'image', 'image/jpeg'))
}
