import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, ErrorText, Glass, goBack, LoadError, Loading, Note, Row, Txt } from '../components/ui'
import { confirm } from '../lib/confirm'
import { useFresh } from '../lib/fresh'
import { longDate, per, rupees, useBuy, useCancelPlan, usePlan, type PlanPage } from '../lib/money'
import { useMe } from '../lib/queries'
import { colors, space } from '../lib/theme'
import { isPast } from '../lib/time'

export default function PlanScreen() {
  const insets = useSafeAreaInsets()
  const client = useQueryClient()
  const me = useMe()
  const page = useFresh(usePlan())
  const buy = useBuy()
  const hasPlan = page.data?.hasPlan

  // Locked episodes waiting below this screen can play now.
  useEffect(() => {
    client.invalidateQueries({ queryKey: ['me'] })
    if (hasPlan) client.invalidateQueries({ queryKey: ['playback'], predicate: (q) => q.state.status === 'error' })
  }, [hasPlan, client])

  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const { current, plans, payments, test } = page.data
  const choosing = !current || current.state === 'stopped'
  return (
    <ScrollView
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => void page.refetch()} tintColor={colors.text} />}
      contentContainerStyle={{ padding: space.md, paddingTop: space.lg, paddingBottom: insets.bottom + space.xl, gap: space.lg }}
    >
      {current?.state === 'stopped' && (
        <Note color={colors.danger} title="Your plan has stopped">The payment did not go through after several tries. Choose a plan to keep watching.</Note>
      )}
      {choosing ? (
        <Choose plans={plans} test={test} buy={buy} isAdmin={me.data?.user.role === 'admin'} />
      ) : (
        <Current current={current} justBought={buy.isSuccess} />
      )}
      {payments.length > 0 && (
        <View>
          <Txt size="heading" accessibilityRole="header">Payments</Txt>
          {payments.map((p) => (
            <Row
              key={p.id}
              title={longDate(p.paidAt)}
              lines={[
                `Covers until ${longDate(p.periodEnd)}${p.method ? ` · ${p.method === 'upi' ? 'UPI' : p.method}` : ''}`,
                p.refunded > 0 && `${rupees(p.refunded)} refunded`,
                p.id,
              ]}
              right={<Txt style={{ fontVariant: ['tabular-nums'], fontWeight: '600' }}>{rupees(p.amount)}</Txt>}
            />
          ))}
        </View>
      )}
    </ScrollView>
  )
}

function Choose({ plans, test, buy, isAdmin }: { plans: PlanPage['plans']; test: boolean; buy: ReturnType<typeof useBuy>; isAdmin: boolean }) {
  const [picked, setPicked] = useState<string | null>(null)
  const plan = plans.find((p) => p.id === picked) ?? plans[0]
  const monthly = plans.find((p) => p.period === 'monthly')
  const saving = (p: PlanPage['plans'][number]) => (p.period === 'yearly' && monthly ? monthly.amount * 12 - p.amount : 0)
  return (
    <>
      <View style={{ gap: space.sm }}>
        <Txt size="display" accessibilityRole="header">Watch every episode</Txt>
        <Txt style={{ color: colors.soft }}>
          {isAdmin ? 'You are an admin, so everything is already open to you. This is what viewers see.' : 'Some episodes are free. A plan opens all the others.'}
        </Txt>
      </View>
      {!plan ? (
        <Note color={colors.amber} title="Plans are not on sale yet">Free episodes still play. Please look again later.</Note>
      ) : (
        <>
          <View accessibilityRole="radiogroup" style={{ gap: 12 }}>
            {plans.map((p) => {
              const on = p === plan
              return (
                <Pressable
                  key={p.id}
                  accessibilityRole="radio"
                  aria-checked={on}
                  accessibilityLabel={`${rupees(p.amount)} a ${per[p.period]}`}
                  onPress={() => setPicked(p.id)}
                  style={[styles.option, on && { borderColor: colors.lilac, backgroundColor: '#1D1938' }]}
                >
                  <View style={[styles.radio, on && { borderColor: colors.lilac }]}>{on && <View style={styles.radioDot} />}</View>
                  <View style={{ flex: 1 }}>
                    <Txt style={{ fontWeight: '600' }}>{p.period === 'monthly' ? 'Monthly' : 'Yearly'}</Txt>
                    {saving(p) > 0 && <Txt size="small" style={{ color: colors.green }}>Saves {rupees(saving(p))} a year</Txt>}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Txt size="display" style={{ fontSize: 28, lineHeight: 36, letterSpacing: 0 }}>{rupees(p.amount)}</Txt>
                    <Txt size="small" muted>a {per[p.period]}</Txt>
                  </View>
                </Pressable>
              )
            })}
          </View>
          <View style={{ gap: 12 }}>
            <ErrorText>{buy.error?.message}</ErrorText>
            <Button label={`Continue with ${rupees(plan.amount)}`} busy={buy.isPending} onPress={() => buy.mutate(plan.id)} />
            <Txt size="small" muted>
              Renews every {per[plan.period]} for {rupees(plan.amount)} until you cancel. You can cancel here at any time and keep watching until the paid time ends. You pay through Razorpay.
            </Txt>
          </View>
          {test && <Note color={colors.amber} title="Test payments">No real money moves.</Note>}
        </>
      )}
    </>
  )
}

function Current({ current: c, justBought }: { current: NonNullable<PlanPage['current']>; justBought: boolean }) {
  const cancel = useCancelPlan()
  const until = c.paidUntil && longDate(c.paidUntil)
  const overdue = !!c.paidUntil && isPast(c.paidUntil)

  async function askCancel() {
    const keep = c.state === 'active' && !overdue
    if (await confirm('Cancel your plan?', keep ? `You can keep watching until ${until}. You will not be charged again.` : 'It ends now, and you will not be charged again.', 'Cancel plan')) {
      cancel.mutate()
    }
  }
  if (c.state === 'confirming') {
    return (
      <View style={{ gap: space.md }}>
        <Txt size="display" accessibilityRole="header">Confirming your payment</Txt>
        <Txt style={{ color: colors.soft }}>This usually takes a few seconds. You can leave this page. We will notify you when your plan starts.</Txt>
        <Loading />
      </View>
    )
  }
  return (
    <>
      <Glass style={{ padding: space.lg, gap: space.sm }}>
        <Txt style={{ color: colors.lilac, fontWeight: '600' }}>{c.period === 'monthly' ? 'Monthly plan' : 'Yearly plan'}</Txt>
        <Txt size="display" accessibilityRole="header">{c.state === 'ending' ? `Open until ${until}` : c.state === 'retrying' ? 'Payment failed' : 'Every episode is open'}</Txt>
        <Txt style={{ color: colors.soft }}>
          {c.state === 'ending'
            ? 'You cancelled, so it will not renew. You can choose a new plan after this date.'
            : c.state === 'retrying' || overdue
              ? `${rupees(c.amount)} a ${per[c.period]}. It was due on ${until}.`
              : `${rupees(c.amount)} a ${per[c.period]}. Renews on ${until}.`}
        </Txt>
        {justBought && c.state === 'active' && <Button label="Start watching" icon="play" style={{ marginTop: 12 }} onPress={goBack} />}
      </Glass>
      {c.state === 'retrying' && (
        <Note color={colors.amber} title="We could not take the payment">
          <Txt style={{ color: colors.soft }}>Razorpay will try again over the next days. Check that your card or UPI app has enough money, or change how you pay.</Txt>
          {c.manageUrl && <Button label="Change how you pay" kind="secondary" style={{ marginTop: space.sm }} onPress={() => Linking.openURL(c.manageUrl!).catch(() => {})} />}
        </Note>
      )}
      {c.state !== 'ending' && (
        <View style={{ gap: 10 }}>
          <ErrorText>{cancel.error?.message}</ErrorText>
          <Button label="Cancel plan" kind="secondary" busy={cancel.isPending} onPress={askCancel} />
        </View>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 84, paddingHorizontal: space.md, paddingVertical: 14, borderRadius: 18, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.16)' },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: 'rgba(255,255,255,0.45)', alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.lilac },
})
