// Google Sign-In here is native only. The browser preview uses the test login.
export const googleReady = false
export async function googleIdToken(): Promise<string | null> {
  return null
}
export async function googleSignOut() {}
