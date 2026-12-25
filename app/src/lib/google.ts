import { GoogleSignin } from '@react-native-google-signin/google-signin'
import { GOOGLE_WEB_CLIENT_ID } from './config'

export const googleReady = GOOGLE_WEB_CLIENT_ID !== ''
if (googleReady) GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID })

/** Returns null when the user closes the Google window. */
export async function googleIdToken(): Promise<string | null> {
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true })
  const result = await GoogleSignin.signIn()
  if (result.type !== 'success') return null
  if (!result.data.idToken) throw new Error('Google did not return a sign-in token.')
  return result.data.idToken
}

/** Forgets the chosen account, so the next login shows the account list again. */
export const googleSignOut = async () => {
  if (googleReady) await GoogleSignin.signOut()
}
