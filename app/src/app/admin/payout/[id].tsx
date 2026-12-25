import * as Clipboard from 'expo-clipboard'
import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { Months } from '../../../components/Months'
import { Button, ErrorText, Field, FormPage, Glass, IconButton, LoadError, Loading, Note, Row, Txt } from '../../../components/ui'
import { useAdminAction } from '../../../lib/admin'
import { confirm } from '../../../lib/confirm'
import { useFresh } from '../../../lib/fresh'
import { longDate, rupees, usePayout } from '../../../lib/money'
import { colors, space } from '../../../lib/theme'

export default function PayoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const page = useFresh(usePayout(id))
  const act = useAdminAction()
  const [reference, setReference] = useState('')
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const { publisher: p, months, owed, payTo } = page.data

  async function markPaid() {
    if (await confirm(`Did you send ${rupees(owed)} to ${p.name}?`, `Reference ${reference.trim()}. They will be told it is on its way. This cannot be undone.`, 'Yes, sent')) {
      act.mutate({ path: `/admin/payouts/${p.id}/paid`, body: { amount: owed, reference: reference.trim() } }, { onSuccess: () => setReference('') })
    }
  }
  return (
    <FormPage>
      <Glass style={{ padding: space.lg, gap: 6 }}>
        <Txt style={{ color: colors.lilac, fontWeight: '600' }}>{owed ? 'To pay' : 'All paid'}</Txt>
        <Txt size="display" accessibilityRole="header" style={{ fontSize: 48, lineHeight: 58 }}>{rupees(owed)}</Txt>
        <Txt style={{ fontWeight: '600' }}>{p.name}</Txt>
        <Txt size="small" style={{ color: colors.soft }}>{p.email}</Txt>
      </Glass>
      {p.banned && <Note color={colors.danger} title="This account is banned">Decide whether you still owe this money before you send it.</Note>}
      {payTo ? (
        <View>
          <Txt size="heading" accessibilityRole="header">Send it to</Txt>
          <Copy label="Name" value={payTo.holder} />
          <Copy label={payTo.kind === 'upi' ? 'UPI ID' : 'Account number'} value={payTo.account} />
          {payTo.ifsc && <Copy label="IFSC code" value={payTo.ifsc} />}
          <Txt size="small" muted style={{ marginTop: 10 }}>Last changed {longDate(payTo.updatedAt)}.</Txt>
        </View>
      ) : (
        <Note color={colors.amber} title="No payment details yet">They have to add a UPI ID or bank account under Earnings first.</Note>
      )}
      {owed > 0 && payTo && (
        <View style={{ gap: 14 }}>
          <Field
            label="Bank reference"
            hint="Send the money with your own bank or UPI app, then write its reference (UTR) here. The app does not send money."
            value={reference}
            onChangeText={setReference}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={60}
          />
          <ErrorText>{act.error?.message}</ErrorText>
          <Button label={`Mark ${rupees(owed)} as paid`} icon="check" busy={act.isPending} disabled={reference.trim().length < 4} onPress={markPaid} />
        </View>
      )}
      {months.length > 0 && (
        <View>
          <Txt size="heading" accessibilityRole="header">Months</Txt>
          <Months months={months} />
        </View>
      )}
    </FormPage>
  )
}

function Copy({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Row
      title={value}
      lines={[label]}
      right={<IconButton bare icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : `Copy ${label}`} onPress={() => Clipboard.setStringAsync(value).then(() => setCopied(true), () => {})} />}
    />
  )
}
