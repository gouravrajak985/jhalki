const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** "12 min", "2 hours", "3 days". */
export function age(iso: string) {
  const minutes = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} min`
  if (minutes < 24 * 60) return plural(Math.floor(minutes / 60), 'hour')
  return plural(Math.floor(minutes / (24 * 60)), 'day')
}

export const isPast = (iso: string) => new Date(iso).getTime() < Date.now()

export function ago(iso: string) {
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'Just now'
  if (ms > 7 * 24 * 60 * 60_000) return new Date(iso).toLocaleDateString()
  return `${age(iso)} ago`
}
