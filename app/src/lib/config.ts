import Constants from 'expo-constants'

const devHost = Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost'

export const API_URL = (process.env.EXPO_PUBLIC_API_URL || (__DEV__ ? `http://${devHost}:4000` : '')).replace(/\/$/, '')
export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? ''
export const DEV_LOGIN = __DEV__ && process.env.EXPO_PUBLIC_DEV_LOGIN === 'true'
