import { useState } from 'react'
import { View } from 'react-native'
import { space } from '../lib/theme'
import { Button, Chip, ErrorText, Field, Txt } from './ui'

/** Asks for the reason behind a refusal. The other person reads it, so common ones are ready to edit. */
export function ReasonForm(props: {
  title: string
  presets: readonly string[]
  confirmLabel: string
  busy: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  return (
    <View style={{ gap: 14 }}>
      <Txt size="heading">{props.title}</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {props.presets.map((p) => <Chip key={p} label={p} selected={reason === p} onPress={() => setReason(p)} />)}
      </View>
      <Field
        label="Reason"
        hint="They will see this."
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={500}
        style={{ minHeight: 84, textAlignVertical: 'top' }}
      />
      <ErrorText>{props.error}</ErrorText>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label="Cancel" kind="secondary" onPress={props.onCancel} />
        <Button label={props.confirmLabel} kind="danger" busy={props.busy} disabled={reason.trim().length < 3} style={{ flex: 1 }} onPress={() => props.onConfirm(reason.trim())} />
      </View>
    </View>
  )
}
