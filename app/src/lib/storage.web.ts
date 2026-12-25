// The browser version is only a development preview.
const KEY = 'session-token'
export const loadToken = async () => localStorage.getItem(KEY)
export const saveToken = async (token: string) => localStorage.setItem(KEY, token)
export const clearToken = async () => localStorage.removeItem(KEY)
