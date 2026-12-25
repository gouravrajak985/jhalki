import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Card } from './api'

export const reasonNames = {
  child_safety: 'A child is harmed or at risk',
  sexual: 'Nudity or sexual content',
  violence: 'Violence or cruelty',
  hate: 'Hate or bullying',
  copied: 'Copied from someone else',
  age_rating: 'The age rating is too low',
  impersonation: 'Pretends to be someone else',
  spam: 'Spam or misleading',
  other: 'Something else',
} as const
export type Reason = keyof typeof reasonNames
export const titleReasons: Reason[] = ['sexual', 'violence', 'hate', 'child_safety', 'copied', 'age_rating', 'spam', 'other']
export const publisherReasons: Reason[] = ['impersonation', 'copied', 'hate', 'child_safety', 'spam', 'other']

export interface PublisherPage {
  publisher: { id: string; name: string }
  blocked: boolean
  isMe: boolean
  titles: Card[]
}
export const usePublisher = (id: string) =>
  useQuery({ queryKey: ['publisher', id], queryFn: () => api<PublisherPage>('GET', `/publishers/${id}`) })
export const useBlocked = () =>
  useQuery({ queryKey: ['blocks'], queryFn: () => api<{ items: { id: string; name: string }[] }>('GET', '/blocks') })

export function useBlock() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, block }: { id: string; block: boolean }) => api(block ? 'PUT' : 'DELETE', `/blocks/${id}`),
    // Their titles go from, or come back to, every list.
    onSuccess: () =>
      Promise.all(['publisher', 'blocks', 'home', 'search', 'watchlist', 'title'].map((key) => client.invalidateQueries({ queryKey: [key] }))),
  })
}

export interface Deletion {
  name: string
  email: string
  paidUntil: string | null
  titles: number
  owed: number
  payable: boolean
}
export const useDeletion = () =>
  useQuery({ queryKey: ['deletion'], queryFn: () => api<Deletion>('GET', '/me/deletion'), staleTime: 0 })
