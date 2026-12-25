import * as Linking from 'expo-linking'
import * as WebBrowser from 'expo-web-browser'

/** Opens the payment page over the app, and comes back when it is done or closed. */
export async function openPayPage(url: string) {
  const back = Linking.createURL('/plan')
  await WebBrowser.openAuthSessionAsync(`${url}?back=${encodeURIComponent(back)}`, back)
}
