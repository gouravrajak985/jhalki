import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Linking, View } from 'react-native'
import { ReasonForm } from '../../../components/Decide'
import { Button, ErrorText, FormPage, Glass, goBack, LoadError, Loading, Message, Txt } from '../../../components/ui'
import { useAdminAction, useRequests } from '../../../lib/admin'
import { useFresh } from '../../../lib/fresh'
import { colors, space } from '../../../lib/theme'
import { ago } from '../../../lib/time'

const REASONS = ['The code is not on your page.', 'This page could not be opened.', 'This page is private.', 'This page does not show your own work.']

export default function RequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const requests = useFresh(useRequests())
  const act = useAdminAction()
  const [rejecting, setRejecting] = useState(false)
  const r = requests.data?.items.find((x) => x.id === id)
  if (requests.isPending) return <Loading />
  if (!requests.data) return <LoadError error={requests.error} retry={requests.refetch} />
  if (!r) return <Message icon="check" title="Nothing to decide here" body="This request was already handled." action={<Button label="Back" kind="secondary" onPress={goBack} />} />

  const youtube = r.platform === 'youtube'
  const decide = (path: string, body?: object) => act.mutate({ path: `/admin/applications/${r.id}/${path}`, body }, { onSuccess: goBack })
  return (
    <FormPage
      footer={
        rejecting ? (
          <ReasonForm
            title="Why not?"
            presets={REASONS}
            confirmLabel="Reject request"
            busy={act.isPending}
            error={act.error?.message}
            onCancel={() => setRejecting(false)}
            onConfirm={(reason) => decide('reject', { reason })}
          />
        ) : (
          <View style={{ gap: 10 }}>
            <ErrorText>{act.error?.message}</ErrorText>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label="Reject" kind="secondary" disabled={act.isPending} onPress={() => setRejecting(true)} />
              <Button label="The code is there, accept" icon="check" busy={act.isPending} style={{ flex: 1 }} onPress={() => decide('accept')} />
            </View>
          </View>
        )
      }
    >
      <View>
        <Txt size="display" numberOfLines={2}>{r.name}</Txt>
        <Txt style={{ color: colors.soft }}>{r.email}</Txt>
        <Txt style={{ color: colors.soft }}>{r.phone}</Txt>
        <Txt size="small" muted style={{ marginTop: 6 }}>Asked {ago(r.createdAt).toLowerCase()}. The phone number is not verified.</Txt>
      </View>
      <View style={{ gap: 12 }}>
        <Txt size="heading">1. Open their {youtube ? 'channel' : 'page'}</Txt>
        <Txt selectable style={{ color: colors.lilac }}>{r.pageUrl}</Txt>
        <Button label={youtube ? 'Open YouTube' : 'Open Instagram'} icon="link" kind="secondary" onPress={() => Linking.openURL(r.pageUrl).catch(() => {})} />
      </View>
      <View style={{ gap: 12 }}>
        <Txt size="heading">2. Find this code in the {youtube ? 'channel description' : 'bio'}</Txt>
        <Glass style={{ padding: space.lg, alignItems: 'center' }}>
          <Txt selectable size="display" style={{ fontSize: 32, lineHeight: 42, letterSpacing: 0.5 }}>{r.code}</Txt>
        </Glass>
        <Txt style={{ color: colors.soft }}>Only the owner can put it there. If it is missing, reject the request and they can try again.</Txt>
      </View>
    </FormPage>
  )
}
