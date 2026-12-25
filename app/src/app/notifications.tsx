import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, type IconName } from '../components/Icon'
import { Thumb } from '../components/Poster'
import { LoadError, Loading, Message, Row } from '../components/ui'
import { api, type Notice } from '../lib/api'
import { useFresh } from '../lib/fresh'
import { noticeTarget } from '../lib/open-notice'
import { useNotifications } from '../lib/queries'
import { colors, space } from '../lib/theme'
import { ago } from '../lib/time'

/** Nothing opens when the title it is about is gone. */
const target = (n: Notice) => (n.data.titleId && !n.art ? undefined : noticeTarget(n))

const icons: Record<string, IconName> = {
  login_elsewhere: 'lock', role_changed: 'profile', application_new: 'people', application_accepted: 'check', application_rejected: 'close',
  payment_received: 'check', payment_failed: 'card', payment_refunded: 'card', plan_ending: 'card', plan_renewing: 'card', plan_ended: 'card', plan_stopped: 'card', plan_cancelled: 'card',
  month_earned: 'rupee', payout_paid: 'rupee', payout_details: 'lock', payouts_due: 'rupee', report_new: 'flag', report_handled: 'check',
}

export default function Notifications() {
  const client = useQueryClient()
  const insets = useSafeAreaInsets()
  const inbox = useFresh(useNotifications())
  const loaded = inbox.isSuccess

  // Seen once opened. The dots stay until the list is next loaded.
  useEffect(() => {
    if (!loaded) return
    api('POST', '/notifications/read')
      .then(() => client.invalidateQueries({ queryKey: ['me'] }))
      .catch(() => {})
  }, [loaded, client])

  if (inbox.isPending) return <Loading />
  if (!inbox.data) return <LoadError error={inbox.error} retry={inbox.refetch} />
  return (
    <FlatList
      data={inbox.data.pages.flatMap((p) => p.items)}
      keyExtractor={(n) => String(n.id)}
      contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: insets.bottom + space.md, flexGrow: 1 }}
      onEndReached={() => inbox.hasNextPage && !inbox.isFetchingNextPage && inbox.fetchNextPage()}
      ListEmptyComponent={<Message icon="bell" title="No notifications yet" body="New episodes and news about your account will appear here." />}
      renderItem={({ item }) => (
        <Row
          onPress={target(item)}
          left={
            item.art ? (
              <Thumb card={item.art} />
            ) : (
              <View style={{ width: 72, height: 72, borderRadius: 9, backgroundColor: '#2A2350', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={icons[item.kind] ?? 'bell'} size={26} color={colors.lilac} />
              </View>
            )
          }
          title={item.title}
          dot={!item.read}
          lines={[item.body, ago(item.createdAt)]}
        />
      )}
    />
  )
}
