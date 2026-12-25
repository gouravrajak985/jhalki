import { useState } from 'react'
import { View } from 'react-native'
import { AGE_RATINGS, GENRES, LANGUAGES, type StudioTitle, type TitleDetails } from '../lib/studio'
import { colors } from '../lib/theme'
import { Button, Choice, ErrorText, Field, Txt } from './ui'

const badges: Record<StudioTitle['status'], [string, string]> = {
  draft: ['Draft', colors.muted],
  in_review: ['In review', colors.amber],
  live: ['Live', colors.green],
  rejected: ['Changes needed', colors.danger],
  unpublished: ['Unpublished', colors.danger],
  banned: ['Removed', colors.danger],
}

/** A coloured dot and a word. */
export function Badge({ status }: { status: StudioTitle['status'] }) {
  const [label, color] = badges[status]
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Txt size="small" style={{ color, fontWeight: '600' }}>{label}</Txt>
    </View>
  )
}

export const RULES = [
  'Publish only videos you made or have written permission to use.',
  'No nudity, sexual content, hate, real violence, or anything harmful to children.',
  'Set the right age rating on every title.',
  'An admin checks everything before it goes live, and can remove it later.',
]

export const Rules = () => (
  <View style={{ gap: 10 }}>
    <Txt size="heading">Publisher rules</Txt>
    {RULES.map((rule, i) => (
      <View key={rule} style={{ flexDirection: 'row', gap: 12 }}>
        <Txt style={{ color: colors.lilac, fontWeight: '700', width: 14 }}>{i + 1}</Txt>
        <Txt style={{ flex: 1, color: colors.soft }}>{rule}</Txt>
      </View>
    ))}
  </View>
)

export function DetailsForm(props: {
  start?: TitleDetails
  submitLabel: string
  disabled?: boolean
  onSubmit: (details: TitleDetails) => Promise<void>
}) {
  const [name, setName] = useState(props.start?.name ?? '')
  const [synopsis, setSynopsis] = useState(props.start?.synopsis ?? '')
  const [genre, setGenre] = useState(props.start?.genre ?? null)
  const [language, setLanguage] = useState(props.start?.language ?? null)
  const [ageRating, setAgeRating] = useState(props.start?.ageRating ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!name.trim() || !synopsis.trim() || !genre || !language || !ageRating) {
      return setError('Fill in the name and description, and choose a genre, language and age rating.')
    }
    setBusy(true)
    setError(null)
    try {
      await props.onSubmit({ name: name.trim(), synopsis: synopsis.trim(), genre, language, ageRating })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Field label="Name" value={name} onChangeText={setName} maxLength={80} />
      <Field
        label="Description"
        value={synopsis}
        onChangeText={setSynopsis}
        maxLength={500}
        multiline
        style={{ minHeight: 96, textAlignVertical: 'top' }}
      />
      <Choice label="Genre" options={GENRES} value={genre} onChange={setGenre} />
      <Choice label="Language" options={LANGUAGES} value={language} onChange={setLanguage} />
      <Choice label="Age rating" options={AGE_RATINGS} value={ageRating} onChange={setAgeRating} />
      <ErrorText>{error}</ErrorText>
      <Button label={props.submitLabel} busy={busy} disabled={props.disabled} onPress={submit} />
    </>
  )
}
