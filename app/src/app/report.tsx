import { useMutation } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Icon } from '../components/Icon'
import { Button, ErrorText, Field, FormPage, goBack, Message, Txt } from '../components/ui'
import { api } from '../lib/api'
import { publisherReasons, reasonNames, titleReasons, useBlock, type Reason } from '../lib/safety'
import { colors, space } from '../lib/theme'

/** Reports a title when there is one, and the publisher otherwise. */
export default function Report() {
  const { titleId, title, episodeId, publisherId, publisher } = useLocalSearchParams<{
    titleId?: string; title?: string; episodeId?: string; publisherId: string; publisher: string
  }>()
  const [reason, setReason] = useState<Reason | null>(null)
  const [note, setNote] = useState('')
  const send = useMutation({
    mutationFn: () => api('POST', '/reports', { ...(titleId ? { titleId, ...(episodeId ? { episodeId } : {}) } : { publisherId }), reason, note: note.trim() }),
  })
  const block = useBlock()

  if (send.isSuccess) {
    return (
      <Message
        icon="check"
        title="Thank you for telling us"
        body={`An admin will look at it. You will find the answer in your notifications. ${publisher} is not told who reported it.`}
        action={
          <View style={{ gap: 10, width: '100%', maxWidth: 280, marginTop: space.sm }}>
            <Button label="Done" onPress={goBack} />
            <Button
              label={`Block ${publisher} too`}
              icon="block"
              kind="secondary"
              busy={block.isPending}
              onPress={() => block.mutate({ id: publisherId, block: true }, { onSuccess: () => router.dismissTo('/') })}
            />
            <ErrorText>{block.error?.message}</ErrorText>
          </View>
        }
      />
    )
  }
  const needsNote = reason === 'other' && note.trim().length < 5
  return (
    <FormPage
      footer={
        <View style={{ gap: 10 }}>
          <ErrorText>{send.error?.message}</ErrorText>
          <Button label="Send report" icon="send" busy={send.isPending} disabled={!reason || needsNote} onPress={() => send.mutate()} />
        </View>
      }
    >
      <View>
        <Txt size="display" accessibilityRole="header" numberOfLines={3}>What is wrong?</Txt>
        <Txt style={{ color: colors.soft }}>{titleId ? `About ${title} by ${publisher}` : `About ${publisher}`}</Txt>
      </View>
      <View accessibilityRole="radiogroup">
        {(titleId ? titleReasons : publisherReasons).map((r) => <Option key={r} label={reasonNames[r]} selected={reason === r} onPress={() => setReason(r)} />)}
      </View>
      <Field
        label={reason === 'other' ? 'Tell us what is wrong' : 'Anything else we should know?'}
        hint={reason === 'other' ? undefined : 'You can leave this empty.'}
        value={note}
        onChangeText={setNote}
        multiline
        maxLength={500}
        style={{ minHeight: 84, textAlignVertical: 'top' }}
      />
    </FormPage>
  )
}

function Option({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      aria-checked={selected}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 13, minHeight: 52, borderBottomWidth: 1, borderBottomColor: colors.line, opacity: pressed ? 0.65 : 1,
      })}
    >
      <Txt style={{ flex: 1, fontWeight: selected ? '700' : '400' }}>{label}</Txt>
      {selected && <Icon name="check" size={19} color={colors.lilac} />}
    </Pressable>
  )
}
