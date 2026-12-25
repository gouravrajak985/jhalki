import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button, Choice, ErrorText, Field, FormPage, goBack, LoadError, Loading, Row, Txt } from '../../components/ui'
import { api } from '../../lib/api'
import { useEarnings } from '../../lib/money'
import { colors } from '../../lib/theme'

const kinds = { 'UPI ID': 'upi', 'Bank account': 'bank' } as const

export default function PayoutDetails() {
  const client = useQueryClient()
  const page = useEarnings()
  const [picked, setPicked] = useState<keyof typeof kinds | null>(null)
  const [holder, setHolder] = useState<string | null>(null)
  const [account, setAccount] = useState('')
  const [again, setAgain] = useState('')
  const [ifsc, setIfsc] = useState('')
  const save = useMutation({
    mutationFn: (body: object) => api('PUT', '/publisher/payout-details', body),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['earnings'] })
      goBack()
    },
  })
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const old = page.data.payTo
  const how = picked ?? (old?.kind === 'bank' ? 'Bank account' : 'UPI ID')
  const bank = kinds[how] === 'bank'
  const name = holder ?? old?.holder ?? ''
  const typo = bank && again !== '' && again.replace(/\s/g, '') !== account.replace(/\s/g, '')
  const ready = name.trim().length > 1 && account.trim() && (!bank || (again && !typo && ifsc.trim()))

  return (
    <FormPage>
      {old && <Row title="Now" lines={[old.holder]} right={<Txt>{old.account}</Txt>} />}
      <Choice
        label="Pay me by"
        options={Object.keys(kinds)}
        value={how}
        onChange={(value) => {
          setPicked(value as keyof typeof kinds)
          setAccount('')
          setAgain('')
        }}
      />
      <Field label="Name on the account" value={name} onChangeText={setHolder} autoCapitalize="words" autoComplete="name" maxLength={100} />
      {bank ? (
        <>
          <Field label="Account number" value={account} onChangeText={setAccount} keyboardType="number-pad" maxLength={24} />
          <Field label="Account number again" value={again} onChangeText={setAgain} keyboardType="number-pad" maxLength={24} />
          <ErrorText>{typo ? 'The two account numbers are different.' : null}</ErrorText>
          <Field label="IFSC code" value={ifsc} onChangeText={setIfsc} autoCapitalize="characters" autoCorrect={false} placeholder="HDFC0001234" maxLength={11} />
        </>
      ) : (
        <Field label="UPI ID" value={account} onChangeText={setAccount} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="name@bank" maxLength={320} />
      )}
      <Txt style={{ color: colors.soft }}>Only admins see the full details, to send your earnings. Check them well: money sent to a wrong account may not come back.</Txt>
      <ErrorText>{save.error?.message}</ErrorText>
      <Button label="Save" busy={save.isPending} disabled={!ready} onPress={() => save.mutate({ kind: kinds[how], holder: name, account, ...(bank ? { ifsc } : {}) })} />
    </FormPage>
  )
}
