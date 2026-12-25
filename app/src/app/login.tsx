import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { useState } from 'react'
import { KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useHeroHeight } from '../components/Poster'
import { Button, Logo, Txt } from '../components/ui'
import { ApiError } from '../lib/api'
import { DEV_LOGIN } from '../lib/config'
import { googleIdToken, googleReady } from '../lib/google'
import { useSession } from '../lib/session'
import { colors, space } from '../lib/theme'

export default function Login() {
  const { signIn, endedMessage } = useSession()
  const insets = useSafeAreaInsets()
  const art = useHeroHeight()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [email, setEmail] = useState('viewer@test.dev')

  async function run(getToken: () => Promise<string | null>) {
    setBusy(true)
    setError(null)
    try {
      const idToken = await getToken()
      if (idToken) await signIn(idToken)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Google sign-in did not work. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const message = error ?? endedMessage
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: art }}>
        <Image source={require('../../assets/login.jpg')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" />
        <LinearGradient colors={['rgba(8,8,11,0)', 'rgba(8,8,11,0.6)', colors.bg]} locations={[0.35, 0.68, 1]} style={StyleSheet.absoluteFill} />
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', padding: space.md, paddingTop: art * 0.6, paddingBottom: insets.bottom + space.lg, gap: 14 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Logo size={42} />
          <Txt style={{ fontSize: 40, lineHeight: 48, fontWeight: '800', letterSpacing: -2 }}>Jhalki</Txt>
        </View>
        <Txt style={{ fontSize: 19, lineHeight: 26, color: colors.soft }}>Movies and web series, one minute at a time.</Txt>
        {message && <Txt accessibilityLiveRegion="polite" style={{ color: error ? colors.danger : colors.text }}>{message}</Txt>}
        {googleReady && (
          <Button label="Continue with Google" mark={<Ionicons name="logo-google" size={18} color={colors.text} />} busy={busy} onPress={() => run(googleIdToken)} />
        )}
        {!googleReady && !DEV_LOGIN && <Txt muted>Google sign-in is not set up in this build.</Txt>}
        {DEV_LOGIN && (
          <>
            <Txt size="small" muted style={{ textAlign: 'center' }}>Development access</Txt>
            <TextInput
              accessibilityLabel="Test email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              style={styles.input}
            />
            <Button label="Test login" kind="secondary" busy={busy} disabled={!email.includes('@')} onPress={() => run(async () => `dev:${email.trim()}`)} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  input: { minHeight: 52, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)', paddingHorizontal: 14, backgroundColor: colors.field, color: colors.text, fontSize: 16 },
})
