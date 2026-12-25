import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { Button, Check, ErrorText, FormPage, LoadError, Loading, Note, Txt } from '../components/ui'
import { confirm } from '../lib/confirm'
import { useFresh } from '../lib/fresh'
import { longDate, rupees } from '../lib/money'
import { useDeletion } from '../lib/safety'
import { useSession } from '../lib/session'
import { colors } from '../lib/theme'

// The same facts are on the server's /delete-account page. Change both.
const DELETED = [
  'Your name, email address and photo.',
  'Your watchlist, watch history, notifications and blocked publishers, and your name on anything you reported.',
  'If you publish: your titles, videos, covers, publisher request and phone number.',
]
const KEPT = [
  'Payment records, without your name, for our accounts and taxes.',
  'How long you watched each publisher this month, without your name, until they get their share.',
  'Your payment details, only if we owe you earnings, until you are paid.',
]

export default function DeleteAccount() {
  const page = useFresh(useDeletion())
  const { deleteAccount } = useSession()
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const { email, paidUntil, titles, owed, payable } = page.data

  async function remove() {
    if (!(await confirm('Delete your account?', `${email} and everything in it will be deleted now. This cannot be undone.`, 'Delete'))) return
    setBusy(true)
    setError(null)
    try {
      await deleteAccount()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <FormPage>
      <View>
        <Txt size="display" accessibilityRole="header">Delete your account</Txt>
        <Txt style={{ color: colors.soft }}>{email}</Txt>
      </View>
      {paidUntil && (
        <Note color={colors.amber} title={`Your plan is paid until ${longDate(paidUntil)}`}>
          It ends at once, and the time that is left is not refunded. You will not be charged again.
        </Note>
      )}
      {titles > 0 && (
        <Note color={colors.amber} title={titles === 1 ? 'Your title goes too' : `Your ${titles} titles go too`}>Nobody can watch them any more.</Note>
      )}
      {owed > 0 && (payable ? (
        <Note color={colors.green} title={`We owe you about ${rupees(owed)}`}>We will still send it to the payment details you gave us.</Note>
      ) : (
        <Note color={colors.danger} title={`You would give up about ${rupees(owed)}`}>
          <Txt style={{ color: colors.soft }}>We owe you this, but we do not know where to send it. Add your payment details first to keep it.</Txt>
          <Button small label="Add payment details" kind="secondary" style={{ alignSelf: 'flex-start', marginTop: 6 }} onPress={() => router.push('/publisher/payout')} />
        </Note>
      ))}
      <Facts title="What is deleted" items={DELETED} />
      <Facts title="What we keep for a while" items={KEPT} />
      <View style={{ gap: 12 }}>
        <Check label="I understand that this cannot be undone." value={sure} onChange={setSure} />
        <ErrorText>{error}</ErrorText>
        <Button label="Delete my account" icon="trash" kind="danger" busy={busy} disabled={!sure} onPress={remove} />
      </View>
    </FormPage>
  )
}

const Facts = ({ title, items }: { title: string; items: string[] }) => (
  <View style={{ gap: 10 }}>
    <Txt size="heading" accessibilityRole="header">{title}</Txt>
    {items.map((text) => <Txt key={text} style={{ color: colors.soft }}>{text}</Txt>)}
  </View>
)
