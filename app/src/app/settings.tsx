import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { ScrollView, Switch, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, ErrorText, LinkRow, Row, Txt } from '../components/ui'
import { api } from '../lib/api'
import { useFresh } from '../lib/fresh'
import { openPhoneSettings, registerPush } from '../lib/push'
import { useMe } from '../lib/queries'
import { useBlocked } from '../lib/safety'
import { colors, space } from '../lib/theme'

const about = {
  on: 'News about your account, plan and titles.',
  ask: 'News about your account, plan and titles.',
  off: 'Turned off in your phone’s settings.',
  unavailable: 'Only in the phone app. Everything is also in your inbox.',
}

export default function Settings() {
  const insets = useSafeAreaInsets()
  const client = useQueryClient()
  const me = useFresh(useMe())
  const blocked = useFresh(useBlocked())
  // Checked again on return, because it can be changed in the phone's settings.
  const push = useFresh(useQuery({ queryKey: ['push'], queryFn: () => registerPush(false), retry: false }))
  const allow = useMutation({ mutationFn: () => registerPush(true), onSettled: () => client.invalidateQueries({ queryKey: ['push'] }) })
  const episodes = useMutation({
    mutationFn: (newEpisodes: boolean) => api('PATCH', '/me/settings', { newEpisodes }),
    onSettled: () => client.invalidateQueries({ queryKey: ['me'] }),
  })
  const wanted = episodes.isPending ? episodes.variables : me.data?.settings.newEpisodes ?? true
  const state = push.data

  return (
    <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: insets.bottom + space.xl, gap: space.lg }}>
      <View>
        <Txt size="heading" accessibilityRole="header">Notifications</Txt>
        <Row
          title="On this phone"
          lines={[push.isError ? 'Could not check. Try again when you are online.' : state ? about[state] : 'Checking...']}
          right={
            state === 'on' ? <Txt style={{ color: colors.green, fontWeight: '600' }}>On</Txt>
            : state === 'ask' ? <Button small label="Turn on" busy={allow.isPending} onPress={() => allow.mutate()} />
            : state === 'off' ? <Button small label="Open settings" kind="secondary" onPress={() => void openPhoneSettings()} />
            : undefined
          }
        />
        <Row
          title="New episodes"
          lines={['When a series in your watchlist gets new ones.']}
          right={
            <Switch
              accessibilityLabel="New episodes"
              value={wanted}
              disabled={!me.data || episodes.isPending}
              onValueChange={(on) => episodes.mutate(on)}
              trackColor={{ true: colors.violet, false: '#4A4A57' }}
              thumbColor="#FFFFFF"
              {...({ activeThumbColor: '#FFFFFF' } as object)}
            />
          }
        />
        <ErrorText>{allow.error?.message ?? episodes.error?.message}</ErrorText>
      </View>
      <View>
        <Txt size="heading" accessibilityRole="header">Account</Txt>
        <LinkRow icon="block" title="Blocked publishers" note={blocked.data && String(blocked.data.items.length)} onPress={() => router.push('/blocked')} />
        <LinkRow icon="trash" title="Delete account" onPress={() => router.push('/delete-account')} />
      </View>
    </ScrollView>
  )
}
