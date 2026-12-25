import { useQueryClient } from '@tanstack/react-query'
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, setSessionEndedHandler, setToken, type User } from './api'
import { googleSignOut } from './google'
import { forgetPhone } from './push'
import { clearToken, loadToken, saveToken } from './storage'

type Status = 'loading' | 'signedOut' | 'signedIn'
interface Session {
  status: Status
  /** Why the last session ended, shown on the login screen. */
  endedMessage: string | null
  signIn(idToken: string): Promise<void>
  signOut(): Promise<void>
  /** Throws when the server did not do it. */
  deleteAccount(): Promise<void>
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children, deviceName }: { children: ReactNode; deviceName: string }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<Status>('loading')
  const [endedMessage, setEndedMessage] = useState<string | null>(null)

  const end = useCallback(
    (message: string | null) => {
      setToken(null)
      setEndedMessage(message)
      setStatus('signedOut')
      queryClient.clear()
      clearToken().catch(() => {})
    },
    [queryClient],
  )

  useEffect(() => {
    setSessionEndedHandler(end)
    loadToken()
      .catch(() => null)
      .then((saved) => {
        setToken(saved)
        setStatus(saved ? 'signedIn' : 'signedOut')
      })
  }, [end])

  const value = useMemo<Session>(
    () => ({
      status,
      endedMessage,
      async signIn(idToken) {
        const result = await api<{ token: string; user: User }>('POST', '/auth/google', { idToken, deviceName })
        await saveToken(result.token)
        setToken(result.token)
        setEndedMessage(null)
        setStatus('signedIn')
      },
      async signOut() {
        // Sign out on this phone even when the server cannot be reached.
        const [told] = await Promise.allSettled([api('POST', '/auth/logout'), googleSignOut()])
        // The server still thinks this phone is signed in, so it would keep sending messages here.
        if (told.status === 'rejected') await forgetPhone().catch(() => {})
        end(null)
      },
      async deleteAccount() {
        await api('DELETE', '/me')
        await googleSignOut().catch(() => {})
        end('Your account is deleted.')
      },
    }),
    [status, endedMessage, deviceName, end],
  )
  return <SessionContext value={value}>{children}</SessionContext>
}

export function useSession() {
  const session = use(SessionContext)
  if (!session) throw new Error('useSession must be used inside SessionProvider')
  return session
}
