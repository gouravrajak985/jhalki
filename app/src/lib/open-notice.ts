import { router } from 'expo-router'
import type { Notice } from './api'

/** Where a notification leads, from the inbox or from a tap on the phone. */
export function noticeTarget({ kind, data }: Pick<Notice, 'kind' | 'data'>): (() => void) | undefined {
  const { titleId, reviewId, applicationId, userId } = data
  if (kind === 'review_new' && reviewId) return () => router.push({ pathname: '/admin/review/[id]', params: { id: reviewId } })
  if (kind === 'application_new' && applicationId) return () => router.push({ pathname: '/admin/request/[id]', params: { id: applicationId } })
  if (kind === 'report_new' && titleId) return () => router.push({ pathname: '/admin/title/[id]', params: { id: titleId } })
  if (kind === 'report_new' && userId) return () => router.push({ pathname: '/admin/person/[id]', params: { id: userId } })
  if (kind === 'application_rejected') return () => router.push('/publisher/apply')
  if (kind === 'application_accepted') return () => router.push('/publisher')
  if (/^(payment|plan)_/.test(kind)) return () => router.push('/plan')
  if (kind === 'payouts_due') return () => router.push('/admin/money')
  if (/^(month_earned|payout_)/.test(kind)) return () => router.push('/publisher/earnings')
  if (kind === 'new_episode' && titleId) return () => router.push({ pathname: '/title/[id]', params: { id: titleId } })
  if (titleId && /^(video_|title_|review_(approved|rejected))/.test(kind)) return () => router.push({ pathname: '/publisher/title/[id]', params: { id: titleId } })
}
