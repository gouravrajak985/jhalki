import { useQueryClient } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { Rules } from '../../components/Studio'
import { Button, Check, Choice, ErrorText, Field, FormPage, Glass, LoadError, Loading, Message, Note, Txt } from '../../components/ui'
import { api } from '../../lib/api'
import { useFresh } from '../../lib/fresh'
import { useMe } from '../../lib/queries'
import { useApplication } from '../../lib/studio'
import { colors, space } from '../../lib/theme'

export default function Apply() {
  const client = useQueryClient()
  const query = useFresh(useApplication())
  const me = useMe()
  const [platform, setPlatform] = useState('Instagram')
  const [page, setPage] = useState('')
  const [phone, setPhone] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (query.isPending || me.isPending) return <Loading />
  if (!query.data) return <LoadError error={query.error} retry={query.refetch} />
  const { code, application } = query.data

  if (me.data && me.data.user.role !== 'user') {
    return <Message icon="check" title="You are a publisher" action={<Button label="My titles" onPress={() => router.replace('/publisher')} />} />
  }
  if (application?.status === 'pending') {
    return (
      <Message
        icon="clock"
        title="We are checking your page"
        body={`${application.pageUrl}\n\nKeep the code ${code} on your page until you get an answer. We will notify you.`}
      />
    )
  }

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await api('POST', '/publisher/application', { platform: platform.toLowerCase(), page, phone, acceptTerms: true })
      await client.invalidateQueries({ queryKey: ['application'] })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const instagram = platform === 'Instagram'
  return (
    <FormPage>
      {application?.status === 'rejected' && (
        <Note color={colors.danger} title="Your last request was not accepted">{application.reason ?? ''}</Note>
      )}
      <Txt style={{ color: colors.soft }}>Show us that you own an Instagram page or YouTube channel. An admin checks it, then you can upload.</Txt>
      <Choice label="1. Where is your page?" options={['Instagram', 'YouTube']} value={platform} onChange={setPlatform} />
      <View style={{ gap: space.sm }}>
        <Txt style={{ fontWeight: '600' }}>2. Add this code to your {instagram ? 'Instagram bio' : 'YouTube channel description'}</Txt>
        <Glass style={{ padding: space.md, gap: 14, alignItems: 'center' }}>
          <Txt selectable size="display" style={{ fontSize: 30, lineHeight: 40, letterSpacing: 0.5 }}>{code}</Txt>
          <Button
            label={copied ? 'Copied' : 'Copy code'}
            small
            icon={copied ? 'check' : 'copy'}
            kind="secondary"
            onPress={() => Clipboard.setStringAsync(code).then(() => setCopied(true), () => {})}
          />
        </Glass>
        <Txt size="small" muted>Only the owner can do this, so it proves the page is yours. You can remove it once you are accepted.</Txt>
      </View>
      <Field
        label="3. Your page"
        value={page}
        onChangeText={setPage}
        placeholder={instagram ? 'instagram.com/yourname' : 'youtube.com/@yourname'}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        maxLength={300}
      />
      <Field
        label="4. Contact phone number"
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        maxLength={30}
        hint="Only admins see this."
      />
      <Rules />
      <Check label="I accept the publisher rules" value={accepted} onChange={setAccepted} />
      <ErrorText>{error}</ErrorText>
      <Button label="Send request" busy={busy} disabled={!accepted || !page.trim() || !phone.trim()} onPress={submit} />
    </FormPage>
  )
}
