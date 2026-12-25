import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import { Linking, Platform } from 'react-native'
import { api, type Notice } from './api'
import { colors } from './theme'

/** ask: not asked yet. off: refused, so only the phone's settings can turn it on. unavailable: this build has no push. */
export type PushState = 'on' | 'ask' | 'off' | 'unavailable'
export type Tapped = Pick<Notice, 'kind' | 'data'>

// `eas init` puts this in app.json. Without it there is nowhere to send to.
const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
})

async function permission(ask: boolean): Promise<PushState> {
  let p = await Notifications.getPermissionsAsync()
  if (!p.granted && p.canAskAgain && ask) p = await Notifications.requestPermissionsAsync()
  return p.granted ? 'on' : p.canAskAgain ? 'ask' : 'off'
}

// The address Google or Apple gave this phone, as last sent to our server.
let sent: unknown
async function send(device: Notifications.DevicePushToken) {
  sent = device.data
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken: device })
  await api('PUT', '/me/push-token', { token })
}

/** Tells our server where this phone is, once the owner allows notifications. */
export async function registerPush(ask: boolean): Promise<PushState> {
  if (!projectId) return 'unavailable'
  if (Platform.OS === 'android') {
    // Android asks for permission only after a channel exists. The server names these two.
    const { DEFAULT, HIGH } = AndroidImportance
    await Notifications.setNotificationChannelAsync('account', { name: 'Account, payments and publishing', importance: HIGH, lightColor: colors.violet })
    await Notifications.setNotificationChannelAsync('episodes', { name: 'New episodes', importance: DEFAULT, lightColor: colors.violet })
  }
  const state = await permission(ask)
  if (state === 'on') await send(await Notifications.getDevicePushTokenAsync())
  return state
}

export const openPhoneSettings = () => Linking.openSettings()

/** Stops messages when the server could not be told about signing out. */
export const forgetPhone = () => (projectId ? Notifications.unregisterForNotificationsAsync() : Promise.resolve())

export function listenForPush(on: { tap: (n: Tapped) => void; arrive: () => void }) {
  const opened = (response: Notifications.NotificationResponse | null) => {
    if (!response) return
    const { kind, ...data } = (response.notification.request.content.data ?? {}) as Notice['data'] & { kind?: string }
    // Otherwise it would open again the next time the app starts.
    Notifications.clearLastNotificationResponse()
    if (kind) on.tap({ kind, data })
  }
  // The tap that started the app.
  opened(Notifications.getLastNotificationResponse())
  const subscriptions = [
    Notifications.addNotificationResponseReceivedListener(opened),
    Notifications.addNotificationReceivedListener(on.arrive),
    // Google gives a phone a new address now and then. This also runs each time we ask for the address,
    // so asking for it here would never end.
    Notifications.addPushTokenListener((device) => {
      if (projectId && device.data !== sent) send(device).catch(() => {})
    }),
  ]
  return () => subscriptions.forEach((s) => s.remove())
}
