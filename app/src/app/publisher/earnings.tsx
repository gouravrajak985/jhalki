import { router } from 'expo-router'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Months } from '../../components/Months'
import { Thumb } from '../../components/Poster'
import { Button, Glass, LinkRow, LoadError, Loading, Note, Row, Txt } from '../../components/ui'
import { useFresh } from '../../lib/fresh'
import { monthName, rupees, useEarnings, watchTime } from '../../lib/money'
import { colors, space } from '../../lib/theme'

export default function Earnings() {
  const insets = useSafeAreaInsets()
  const page = useFresh(useEarnings())
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const { share, thisMonth, titles, months, payTo } = page.data
  const owed = months.filter((m) => !m.paidAt).reduce((sum, m) => sum + m.amount, 0)
  const change = () => router.push('/publisher/payout')
  return (
    <ScrollView
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => void page.refetch()} tintColor={colors.text} />}
      contentContainerStyle={{ padding: space.md, paddingBottom: insets.bottom + space.xl, gap: space.lg }}
    >
      <Glass style={{ padding: space.lg, gap: 6 }}>
        <Txt style={{ color: colors.lilac, fontWeight: '600' }}>{monthName(thisMonth.month)} so far</Txt>
        <Txt size="display" accessibilityRole="header" style={{ fontSize: 48, lineHeight: 58 }}>{rupees(thisMonth.amount)}</Txt>
        <Txt style={{ color: colors.soft }}>This can still change. The amount is fixed when the month ends.</Txt>
      </Glass>

      {!payTo && (
        <Note color={colors.amber} title={owed ? `${rupees(owed)} is waiting for you` : 'Tell us where to pay you'}>
          <Txt style={{ color: colors.soft }}>Add your UPI ID or bank account, so we can send your earnings.</Txt>
          <Button label="Add payment details" style={{ marginTop: space.sm }} onPress={change} />
        </Note>
      )}

      {titles.length > 0 && (
        <View>
          <Txt size="heading" accessibilityRole="header">Watched this month</Txt>
          {titles.map((t) => (
            <Row
              key={t.id}
              left={<Thumb card={t} width={54} />}
              title={t.name}
              lines={[`${t.viewers} viewer${t.viewers === 1 ? '' : 's'}`, t.paidMs > 0 && `${watchTime(t.paidMs)} on a plan`]}
              right={<Txt style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>{watchTime(t.watchedMs)}</Txt>}
            />
          ))}
        </View>
      )}

      {months.length > 0 && (
        <View>
          <Txt size="heading" accessibilityRole="header">Past months</Txt>
          <Months months={months} />
        </View>
      )}

      {payTo && (
        <View>
          <Txt size="heading" accessibilityRole="header">Where we pay you</Txt>
          <LinkRow icon={payTo.kind === 'upi' ? 'rupee' : 'card'} title={payTo.account} note="Change" onPress={change} />
        </View>
      )}

      <View style={{ gap: 6 }}>
        <Txt size="heading" accessibilityRole="header">How it is counted</Txt>
        <Txt style={{ color: colors.soft }}>
          {share}% of what each viewer pays goes to the publishers they watched that month, by watch time. Razorpay’s fee and refunds come off first. Time watched without a plan does not earn.
        </Txt>
      </View>
    </ScrollView>
  )
}
