import { router } from 'expo-router'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../components/Icon'
import { LoadError, Loading, Note, Row, Txt } from '../../components/ui'
import { useFresh } from '../../lib/fresh'
import { monthName, rupees, useMoney, type Money } from '../../lib/money'
import { colors, space } from '../../lib/theme'

const notes: Record<Money['payments'], [title: string, body: string] | null> = {
  off: ['Payments are off', 'Nobody can buy a plan until the Razorpay keys are set on the server.'],
  practice: ['Practice payments', 'Razorpay is not connected. Plans can be tried, but no money moves.'],
  test: ['Razorpay test mode', 'No real money moves. Use live keys when you are ready to sell.'],
  live: null,
}

export default function MoneyScreen() {
  const insets = useSafeAreaInsets()
  const page = useFresh(useMoney())
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const m = page.data
  const note = notes[m.payments]
  const prices = [m.prices.monthly && `${rupees(m.prices.monthly)} a month`, m.prices.yearly && `${rupees(m.prices.yearly)} a year`].filter(Boolean)
  return (
    <ScrollView
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => void page.refetch()} tintColor={colors.text} />}
      contentContainerStyle={{ padding: space.md, paddingTop: space.lg, paddingBottom: insets.bottom + space.xl, gap: space.lg }}
    >
      <View>
        <Txt style={{ color: colors.lilac, fontWeight: '600' }}>Income for {monthName(m.month)}</Txt>
        <Txt size="display" accessibilityRole="header" style={{ fontSize: 48, lineHeight: 60 }}>{rupees(m.income)}</Txt>
        <Txt style={{ color: colors.soft }}>After Razorpay’s fee and refunds. A yearly payment is spread over its months.</Txt>
      </View>
      {note && <Note color={colors.amber} title={note[0]}>{note[1]}</Note>}
      {(m.payments === 'test' || m.payments === 'live') && !m.webhooks && (
        <Note color={colors.amber} title="Webhooks are not set up">Renewals and refunds are noticed up to an hour late.</Note>
      )}
      <View>
        <Row title="Viewers with a plan" right={<Txt style={{ fontVariant: ['tabular-nums'] }}>{m.viewers}</Txt>} />
        <Row
          title="Prices and share"
          lines={[prices.length ? prices.join(', ') : 'No plans on sale', `${m.share}% goes to publishers`]}
          onPress={() => router.push('/admin/prices')}
          right={<Icon name="next" size={18} />}
        />
      </View>
      <View>
        <Txt size="heading" accessibilityRole="header">To pay</Txt>
        {m.owed.length === 0 && <Txt style={{ color: colors.soft, marginTop: 6 }}>Nothing to pay. Each month is added here when it ends.</Txt>}
        {m.owed.map((o) => (
          <Row
            key={o.id}
            title={o.name}
            lines={[`${o.months} month${o.months === 1 ? '' : 's'}`, !o.ready && 'No payment details yet']}
            onPress={() => router.push({ pathname: '/admin/payout/[id]', params: { id: o.id } })}
            right={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Txt style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>{rupees(o.amount)}</Txt>
                <Icon name="next" size={18} />
              </View>
            }
          />
        ))}
      </View>
    </ScrollView>
  )
}
