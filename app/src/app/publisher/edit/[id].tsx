import { router, useLocalSearchParams } from 'expo-router'
import { DetailsForm } from '../../../components/Studio'
import { FormPage, LoadError, Loading } from '../../../components/ui'
import { api } from '../../../lib/api'
import { useStudioChange, useStudioPage, type StudioPage } from '../../../lib/studio'

export default function EditTitle() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const page = useStudioPage(id)
  const change = useStudioChange(id)
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  return (
    <FormPage>
      <DetailsForm
        start={page.data.title}
        submitLabel="Save"
        onSubmit={async (details) => {
          await change.mutateAsync(() => api<StudioPage>('PATCH', `/publisher/titles/${id}`, details))
          router.back()
        }}
      />
    </FormPage>
  )
}
