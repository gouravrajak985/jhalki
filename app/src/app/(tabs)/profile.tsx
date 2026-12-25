import { router } from 'expo-router'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { Avatar } from '../../components/Avatar'
import { Button, Glass, Header, LinkRow, LoadError, Loading, Tag, Txt } from '../../components/ui'
import { roleNames, useOverview } from '../../lib/admin'
import { useFresh } from '../../lib/fresh'
import { useMe, useWatchlist } from '../../lib/queries'
import { useSession } from '../../lib/session'
import { colors, space } from '../../lib/theme'

export default function Profile() {
  const me = useFresh(useMe())
  const saved = useWatchlist()
  const { signOut } = useSession()
  const [busy, setBusy] = useState(false)
  const user = me.data?.user
  const unread = me.data?.unreadNotifications ?? 0

  return (
    <View style={{ flex: 1 }}>
      <Header title="Profile" />
      <ScrollView contentContainerStyle={{ padding: space.md, flexGrow: 1 }}>
        {me.isPending ? (
          <Loading />
        ) : !user ? (
          <LoadError error={me.error!} retry={me.refetch} />
        ) : (
          <Glass style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: space.md, gap: space.sm }}>
            <Avatar user={user} />
            <Txt size="heading" numberOfLines={1} style={{ marginTop: space.sm }}>{user.name}</Txt>
            <Txt numberOfLines={1} style={{ color: colors.soft }}>{user.email}</Txt>
            <Tag>{roleNames[user.role]}</Tag>
          </Glass>
        )}
        {user?.role === 'admin' && <DeskRow />}
        {user && (user.role === 'user' ? (
          <LinkRow icon="video" title="Become a publisher" onPress={() => router.push('/publisher/apply')} />
        ) : (
          <>
            <LinkRow icon="film" title="My titles" onPress={() => router.push('/publisher')} />
            <LinkRow icon="rupee" title="Earnings" onPress={() => router.push('/publisher/earnings')} />
          </>
        ))}
        {me.data && (
          <LinkRow
            icon="card"
            title="Your plan"
            note={user?.role === 'admin' ? undefined : me.data.hasPlan ? 'Active' : <Tag>Get a plan</Tag>}
            onPress={() => router.push('/plan')}
          />
        )}
        <LinkRow
          icon="bell"
          title="Notifications"
          note={unread ? <Tag>{unread} new</Tag> : undefined}
          onPress={() => router.push('/notifications')}
        />
        <LinkRow icon="watchlist" title="Watchlist" note={saved.data && String(saved.data.items.length)} onPress={() => router.navigate('/watchlist')} />
        <LinkRow icon="settings" title="Settings" onPress={() => router.push('/settings')} />
        <Button
          label="Sign out"
          icon="exit"
          kind="secondary"
          busy={busy}
          style={{ marginTop: space.md }}
          onPress={() => {
            setBusy(true)
            signOut()
          }}
        />
      </ScrollView>
    </View>
  )
}

function DeskRow() {
  const overview = useFresh(useOverview())
  const waiting = overview.data ? overview.data.reviews + overview.data.applications + overview.data.reports : 0
  return <LinkRow icon="shield" title="Admin desk" note={waiting ? <Tag>{waiting} waiting</Tag> : undefined} onPress={() => router.push('/admin')} />
}
