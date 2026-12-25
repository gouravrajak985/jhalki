import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button, ErrorText, Field, FormPage, goBack, LoadError, Loading } from '../../components/ui'
import { api } from '../../lib/api'
import { confirm } from '../../lib/confirm'
import { rupees, useMoney, type Money } from '../../lib/money'

export default function Prices() {
  const page = useMoney()
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  return <Form money={page.data} />
}

const asText = (paise: number | null) => (paise === null ? '' : String(paise / 100))
/** Null for an empty field, undefined when it is not a price. */
function asPaise(text: string) {
  const clean = text.replace(/[₹,\s]/g, '')
  if (!clean) return null
  const paise = Math.round(Number(clean) * 100)
  return /^\d+(\.\d{1,2})?$/.test(clean) && paise >= 100 && paise <= 1_500_000 ? paise : undefined
}

function Form({ money }: { money: Money }) {
  const client = useQueryClient()
  const [monthly, setMonthly] = useState(asText(money.prices.monthly))
  const [yearly, setYearly] = useState(asText(money.prices.yearly))
  const [share, setShare] = useState(String(money.share))
  const prices = { monthly: asPaise(monthly), yearly: asPaise(yearly) }
  const percent = /^\d{1,3}$/.test(share) && Number(share) <= 100 ? Number(share) : undefined
  const changed = (['monthly', 'yearly'] as const).filter((p) => prices[p] !== money.prices[p])
  const wrong = prices.monthly === undefined || prices.yearly === undefined || percent === undefined

  const save = useMutation({
    mutationFn: async () => {
      for (const period of changed) await api('POST', '/admin/plans', { period, amount: prices[period] })
      if (percent !== money.share) await api('POST', '/admin/share', { percent })
    },
    onSettled: () => {
      client.invalidateQueries({ queryKey: ['admin'] })
      client.invalidateQueries({ queryKey: ['plan'] })
    },
    onSuccess: goBack,
  })
  async function submit() {
    const lines = [
      ...changed.map((p) => `${p === 'monthly' ? 'Monthly' : 'Yearly'}: ${prices[p] ? rupees(prices[p]) : 'not on sale'}`),
      ...(percent !== money.share ? [`Publishers get ${percent}%, from this month on`] : []),
    ]
    if (await confirm('Save these changes?', `${lines.join('\n')}${changed.length ? '\n\nPeople who already have a plan keep their price.' : ''}`, 'Save')) save.mutate()
  }
  return (
    <FormPage>
      <Field label="Monthly plan, in rupees" value={monthly} onChangeText={setMonthly} keyboardType="decimal-pad" maxLength={9} placeholder="Not on sale" />
      <Field label="Yearly plan, in rupees" value={yearly} onChangeText={setYearly} keyboardType="decimal-pad" maxLength={9} placeholder="Not on sale" hint="Leave a price empty to stop selling that plan. Prices can be ₹1 to ₹15,000." />
      <Field label="Publishers' share, in percent" value={share} onChangeText={setShare} keyboardType="number-pad" maxLength={3} hint="Taken from what each viewer pays, after Razorpay's fee. Months that have ended do not change." />
      <ErrorText>{wrong ? 'Check the numbers above.' : save.error?.message}</ErrorText>
      <Button label="Save" busy={save.isPending} disabled={wrong || (!changed.length && percent === money.share)} onPress={submit} />
    </FormPage>
  )
}
