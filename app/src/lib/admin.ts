import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Card, type Role, type User } from './api'
import type { Reason } from './safety'

export const roleNames: Record<Role, string> = { user: 'Viewer', publisher: 'Publisher', admin: 'Admin' }

export interface Review {
  id: string
  submittedAt: string
  publisher: { id: string; name: string; email: string }
  /** Live when only new episodes are being reviewed. */
  title: Card & { synopsis: string; status: 'in_review' | 'live' }
  episodes: { id: string; season: number; number: number; name: string; durationMs: number; isFree: boolean }[]
}
export interface PublisherRequest {
  id: string
  platform: 'instagram' | 'youtube'
  pageUrl: string
  createdAt: string
  phone: string
  code: string
  userId: string
  name: string
  email: string
}
export interface AdminTitle extends Card {
  synopsis: string
  status: 'draft' | 'in_review' | 'rejected' | 'live' | 'unpublished' | 'banned'
  statusReason: string | null
  featured: boolean
  publishedAt: string | null
  publisher: { id: string; name: string; email: string; banned: boolean }
  episodeCount: number
}
export interface Person extends User {
  bannedAt: string | null
  banReason: string | null
  createdAt: string
}
export interface PersonPage extends Person {
  liveTitles: number
  pageUrl: string | null
  /** Set while they have a plan. */
  paidUntil: string | null
  locked: boolean
}

export interface OpenReport {
  id: string
  reason: Reason
  note: string
  createdAt: string
  /** What they were watching when they reported it. */
  episode: { id: string; season: number; number: number } | null
}
export interface Reported {
  id: string
  kind: 'title' | 'person'
  name: string
  count: number
  urgent: boolean
  since: string
  reasons: Reason[]
  art: Pick<Card, 'name' | 'posterUrl' | 'posterColors'> | null
}

// Every admin query starts with 'admin', so one change refreshes them all.
export const useOverview = () =>
  useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () => api<{ reviews: number; applications: number; reports: number; liveTitles: number; users: number; owed: number }>('GET', '/admin/overview'),
  })
export const useReviews = () =>
  useQuery({ queryKey: ['admin', 'reviews'], queryFn: () => api<{ items: Review[] }>('GET', '/admin/reviews') })
export const useRequests = () =>
  useQuery({ queryKey: ['admin', 'requests'], queryFn: () => api<{ items: PublisherRequest[] }>('GET', '/admin/applications') })
export const useReported = () =>
  useQuery({ queryKey: ['admin', 'reports'], queryFn: () => api<{ items: Reported[] }>('GET', '/admin/reports') })
export const useAdminTitle = (id: string) =>
  useQuery({ queryKey: ['admin', 'title', id], queryFn: () => api<{ title: AdminTitle; reports: OpenReport[] }>('GET', `/admin/titles/${id}`) })
export const usePerson = (id: string) =>
  useQuery({ queryKey: ['admin', 'person', id], queryFn: () => api<{ user: PersonPage; reports: OpenReport[] }>('GET', `/admin/users/${id}`) })

const PAGE = 50
/** A searchable list that loads more as it scrolls. */
export const useAdminList = <T,>(what: 'titles' | 'users', q: string, filter: [name: string, value: string] | null) =>
  useInfiniteQuery({
    queryKey: ['admin', what, q, filter?.[1] ?? null],
    queryFn: ({ pageParam }) =>
      api<{ items: T[] }>(
        'GET',
        `/admin/${what}?limit=${PAGE}&offset=${pageParam}${q ? `&q=${encodeURIComponent(q)}` : ''}${filter ? `&${filter[0]}=${filter[1]}` : ''}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.items.length === PAGE ? pages.length * PAGE : null),
    placeholderData: (previous) => previous,
  })

export function useAdminAction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object }) => api('POST', path, body ?? {}),
    onSettled: () => {
      client.invalidateQueries({ queryKey: ['admin'] })
      client.invalidateQueries({ queryKey: ['home'] })
    },
  })
}
