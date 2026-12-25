import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Card } from './api'
import { API_URL } from './config'
import { openPayPage } from './pay'

/** Paise to "₹1,23,456" or "₹87.50". */
export function rupees(paise: number) {
  const [whole, part] = (paise / 100).toFixed(2).split('.')
  return `₹${whole!.replace(/(\d)(?=(\d\d)+\d$)/g, '$1,')}${part === '00' ? '' : `.${part}`}`
}
export const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
/** "2026-12" to "December 2026". */
export function monthName(month: string) {
  const [year, number] = month.split('-').map(Number)
  return new Date(year!, number! - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}
export function watchTime(ms: number) {
  const minutes = ms / 60_000
  if (minutes < 1) return `${Math.round(ms / 1000)} sec`
  return minutes < 100 ? `${Math.round(minutes)} min` : `${(minutes / 60).toLocaleString('en-IN', { maximumFractionDigits: 1 })} hours`
}

type Period = 'monthly' | 'yearly'
export const per: Record<Period, string> = { monthly: 'month', yearly: 'year' }

export interface PlanPage {
  hasPlan: boolean
  current: {
    /** confirming: paid but not confirmed yet. retrying: a renewal failed. stopped: it failed for good. ending: cancelled, still paid for. */
    state: 'confirming' | 'active' | 'retrying' | 'stopped' | 'ending'
    period: Period
    amount: number
    paidUntil: string | null
    /** Razorpay's page for changing the card or UPI app. */
    manageUrl: string | null
  } | null
  plans: { id: string; period: Period; amount: number }[]
  payments: { id: string; amount: number; refunded: number; method: string | null; paidAt: string; periodEnd: string }[]
  test: boolean
}

export const usePlan = (enabled = true) =>
  useQuery({
    queryKey: ['plan'],
    enabled,
    queryFn: () => api<PlanPage>('GET', '/plan'),
    refetchInterval: (q) => (q.state.data?.current?.state === 'confirming' ? 3000 : false),
  })

export function useBuy() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (planId: string) => {
      const { payPath } = await api<{ payPath: string }>('POST', '/plan/subscribe', { planId })
      await openPayPage(API_URL + payPath)
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['plan'] }),
  })
}

export function useCancelPlan() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api('POST', '/plan/cancel'),
    onSettled: () => client.invalidateQueries({ queryKey: ['plan'] }),
  })
}

export interface MonthEarned {
  month: string
  amount: number
  paidMs: number
  paidAt: string | null
  reference: string | null
}
export interface PayTo {
  kind: 'upi' | 'bank'
  holder: string
  account: string
  ifsc: string | null
}
export interface Earnings {
  share: number
  thisMonth: { month: string; amount: number }
  titles: (Pick<Card, 'id' | 'kind' | 'name' | 'posterUrl' | 'posterColors'> & { watchedMs: number; paidMs: number; viewers: number })[]
  months: MonthEarned[]
  payTo: PayTo | null
}
export const useEarnings = () => useQuery({ queryKey: ['earnings'], queryFn: () => api<Earnings>('GET', '/publisher/earnings') })

export interface Money {
  month: string
  income: number
  share: number
  viewers: number
  prices: Record<Period, number | null>
  owed: { id: string; name: string; email: string; amount: number; months: number; ready: boolean }[]
  payments: 'off' | 'practice' | 'test' | 'live'
  webhooks: boolean
}
export const useMoney = () => useQuery({ queryKey: ['admin', 'money'], queryFn: () => api<Money>('GET', '/admin/money') })

export interface Payout {
  publisher: { id: string; name: string; email: string; photoUrl: string | null; banned: boolean }
  months: MonthEarned[]
  owed: number
  payTo: (PayTo & { updatedAt: string }) | null
}
export const usePayout = (id: string) => useQuery({ queryKey: ['admin', 'payout', id], queryFn: () => api<Payout>('GET', `/admin/payouts/${id}`) })
