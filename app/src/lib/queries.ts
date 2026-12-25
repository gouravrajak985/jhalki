import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Card, type Home, type Notice, type Playback, type TitlePage, type User } from './api'
import { API_URL } from './config'

export const useMe = () =>
  useQuery({ queryKey: ['me'], queryFn: () => api<{ user: User; unreadNotifications: number; hasPlan: boolean; settings: { newEpisodes: boolean } }>('GET', '/me') })

export const useHome = () => useQuery({ queryKey: ['home'], queryFn: () => api<Home>('GET', '/home') })

/** Preview also returns work that is not public yet, to its publisher and to admins. */
export const useTitle = (id: string, preview = false) =>
  useQuery({
    queryKey: preview ? ['title-preview', id] : ['title', id],
    queryFn: () => api<TitlePage>('GET', `/titles/${id}${preview ? '?preview=true' : ''}`),
    staleTime: preview ? 0 : undefined,
  })

export const usePlayback = (episodeId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['playback', episodeId],
    enabled,
    // Links work for at least an hour.
    staleTime: 45 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const p = await api<Playback>('GET', `/episodes/${episodeId}/playback`)
      return {
        ...p,
        url: API_URL + p.url,
        posterUrl: API_URL + p.posterUrl,
        previews: { ...p.previews, sheets: p.previews.sheets.map((s) => API_URL + s) },
      }
    },
  })

export const useWatchlist = () =>
  useQuery({ queryKey: ['watchlist'], queryFn: () => api<{ items: Card[] }>('GET', '/watchlist') })

export const useSearch = (q: string, kind: string | null) =>
  useQuery({
    queryKey: ['search', q, kind],
    queryFn: () => api<{ items: Card[] }>('GET', `/search?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ''}`),
    // Keep the old results on screen while the next ones load.
    placeholderData: (previous) => previous,
  })

export function useToggleWatchlist(id: string) {
  const client = useQueryClient()
  const key = ['title', id]
  const set = (inWatchlist: boolean) =>
    client.setQueryData<TitlePage>(key, (page) => page && { ...page, title: { ...page.title, inWatchlist } })
  return useMutation({
    mutationFn: (add: boolean) => api(add ? 'PUT' : 'DELETE', `/watchlist/${id}`),
    onMutate: async (add) => {
      await client.cancelQueries({ queryKey: key })
      set(add)
    },
    onError: (_error, add) => set(!add),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['watchlist'] }),
        client.invalidateQueries({ queryKey: ['home'] }),
      ]),
  })
}

export const useNotifications = () =>
  useInfiniteQuery({
    queryKey: ['notifications'],
    queryFn: ({ pageParam }) =>
      api<{ items: Notice[]; nextBefore: number | null }>('GET', `/notifications${pageParam ? `?before=${pageParam}` : ''}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextBefore,
  })
