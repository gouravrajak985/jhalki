import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { noticeTarget } from '../lib/open-notice'
import { listenForPush, registerPush } from '../lib/push'

/** Runs while somebody is signed in. Asks for permission right after the first login, never before it. */
export function Push() {
  const client = useQueryClient()
  useEffect(() => {
    const refresh = () => {
      client.invalidateQueries({ queryKey: ['me'] })
      client.invalidateQueries({ queryKey: ['notifications'] })
    }
    registerPush(true).then(() => client.invalidateQueries({ queryKey: ['push'] }), () => {})
    return listenForPush({
      arrive: refresh,
      tap: (n) => {
        refresh()
        const open = noticeTarget(n)
        if (open) open()
        else router.push('/notifications')
      },
    })
  }, [client])
  return null
}
