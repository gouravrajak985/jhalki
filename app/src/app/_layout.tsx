import { Anton_400Regular, useFonts } from '@expo-google-fonts/anton'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Constants from 'expo-constants'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { AppState, Platform, View } from 'react-native'
import { Push } from '../components/Push'
import { Header, Loading } from '../components/ui'
import { ApiError } from '../lib/api'
import { SessionProvider, useSession } from '../lib/session'
import { colors, MAX_WEB_WIDTH } from '../lib/theme'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Retry lost connections, but not answers such as "not found".
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
  },
})
const deviceName = Constants.deviceName ?? (Platform.OS === 'web' ? 'Web browser' : 'Phone')

export default function RootLayout() {
  // Refresh when the user comes back to the app, which also notices a login on another phone.
  useEffect(() => {
    if (Platform.OS === 'web') return
    const sub = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'))
    return () => sub.remove()
  }, [])
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider deviceName={deviceName}>
        <StatusBar style="light" />
        {Platform.OS === 'web' ? (
          <View style={{ flex: 1, width: '100%', maxWidth: MAX_WEB_WIDTH, alignSelf: 'center' }}><Screens /></View>
        ) : (
          <Screens />
        )}
      </SessionProvider>
    </QueryClientProvider>
  )
}

function Screens() {
  const { status } = useSession()
  const [fontReady, fontError] = useFonts({ Anton_400Regular })
  if (status === 'loading' || (!fontReady && !fontError)) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading /></View>
  return (
    <>
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.bg },
        header: ({ options }) => <Header back title={options.title ?? ''} />,
      }}
    >
      <Stack.Protected guard={status === 'signedIn'}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="title/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="watch/[id]" options={{ headerShown: false, contentStyle: { backgroundColor: '#000000' } }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="plan" options={{ title: 'Your plan' }} />
        <Stack.Screen name="by/[id]" options={{ title: 'Publisher' }} />
        <Stack.Screen name="report" options={{ title: 'Report' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="blocked" options={{ title: 'Blocked publishers' }} />
        <Stack.Screen name="delete-account" options={{ title: 'Delete account' }} />
        <Stack.Screen name="publisher/apply" options={{ title: 'Become a publisher' }} />
        <Stack.Screen name="publisher/index" options={{ title: 'My titles' }} />
        <Stack.Screen name="publisher/new" options={{ title: 'New title' }} />
        <Stack.Screen name="publisher/edit/[id]" options={{ title: 'Edit details' }} />
        <Stack.Screen name="publisher/title/[id]" options={{ title: '' }} />
        <Stack.Screen name="publisher/earnings" options={{ title: 'Earnings' }} />
        <Stack.Screen name="publisher/payout" options={{ title: 'Where we pay you' }} />
        {/* The server refuses these to anyone who is not an admin. */}
        <Stack.Screen name="admin/index" options={{ title: 'Admin desk' }} />
        <Stack.Screen name="admin/review/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="admin/request/[id]" options={{ title: 'Publisher request' }} />
        <Stack.Screen name="admin/titles" options={{ title: 'Titles' }} />
        <Stack.Screen name="admin/title/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="admin/people" options={{ title: 'People' }} />
        <Stack.Screen name="admin/person/[id]" options={{ title: 'Account' }} />
        <Stack.Screen name="admin/money" options={{ title: 'Money' }} />
        <Stack.Screen name="admin/prices" options={{ title: 'Prices and share' }} />
        <Stack.Screen name="admin/payout/[id]" options={{ title: 'Payout' }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'signedOut'}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
    {status === 'signedIn' && <Push />}
    </>
  )
}
