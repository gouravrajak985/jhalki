import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { DetailsForm, Rules } from '../../components/Studio'
import { Check, Choice, FormPage, LoadError, Loading, Txt } from '../../components/ui'
import { api } from '../../lib/api'
import { useStudioTitles, type StudioPage } from '../../lib/studio'

export default function NewTitle() {
  const client = useQueryClient()
  const titles = useStudioTitles()
  const [kind, setKind] = useState('Movie')
  const [accepted, setAccepted] = useState(false)
  if (titles.isPending) return <Loading />
  if (!titles.data) return <LoadError error={titles.error} retry={titles.refetch} />
  const needsTerms = !titles.data.termsAccepted
  return (
    <FormPage>
      <Choice label="What are you making?" options={['Movie', 'Web series']} value={kind} onChange={setKind} />
      <Txt size="small" muted>
        {kind === 'Movie' ? 'One vertical video, up to 60 seconds.' : 'Many vertical videos in order, each up to 60 seconds.'}
      </Txt>
      {needsTerms && <Rules />}
      {needsTerms && <Check label="I accept the publisher rules" value={accepted} onChange={setAccepted} />}
      <DetailsForm
        submitLabel="Create draft"
        disabled={needsTerms && !accepted}
        onSubmit={async (details) => {
          const page = await api<StudioPage>('POST', '/publisher/titles', {
            ...details,
            kind: kind === 'Movie' ? 'movie' : 'series',
            acceptTerms: needsTerms && accepted,
          })
          client.setQueryData(['studio', page.title.id], page)
          client.invalidateQueries({ queryKey: ['studio'], exact: true })
          router.replace({ pathname: '/publisher/title/[id]', params: { id: page.title.id } })
        }}
      />
    </FormPage>
  )
}
