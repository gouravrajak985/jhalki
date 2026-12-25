import { OAuth2Client } from 'google-auth-library'

export interface GoogleProfile {
  sub: string
  email: string
  name: string
  photoUrl: string | null
}
/** Resolves to null when the token is not a valid sign-in for this app. */
export type VerifyGoogle = (idToken: string) => Promise<GoogleProfile | null>

export function googleVerifier(clientId: string): VerifyGoogle {
  const client = new OAuth2Client()
  return async (idToken) => {
    try {
      const ticket = await client.verifyIdToken({ idToken, audience: clientId })
      const p = ticket.getPayload()
      if (!p?.sub || !p.email || !p.email_verified) return null
      return { sub: p.sub, email: p.email.toLowerCase(), name: p.name ?? p.email, photoUrl: p.picture ?? null }
    } catch {
      return null
    }
  }
}

/** Local development only: accepts "dev:someone@example.com" as a sign-in. */
export const devVerifier: VerifyGoogle = async (idToken) => {
  const email = /^dev:(\S+@\S+)$/.exec(idToken)?.[1]?.toLowerCase()
  return email ? { sub: idToken.toLowerCase(), email, name: email.split('@')[0]!, photoUrl: null } : null
}
