import { router } from 'expo-router'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../components/Icon'
import { Thumb } from '../../components/Poster'
import { Badge } from '../../components/Studio'
import { Button, LoadError, Loading, Message, Row } from '../../components/ui'
import { useFresh } from '../../lib/fresh'
import { useStudioTitles } from '../../lib/studio'
import { space } from '../../lib/theme'

export default function MyTitles() {
  const insets = useSafeAreaInsets()
  const titles = useFresh(useStudioTitles())
  if (titles.isPending) return <Loading />
  if (!titles.data) return <LoadError error={titles.error} retry={titles.refetch} />
  const create = <Button label="New movie or series" icon="plus" onPress={() => router.push('/publisher/new')} />
  if (!titles.data.items.length) {
    return <Message icon="film" title="Make your first title" body="A movie is one vertical video. A web series is many, in order." action={create} />
  }
  return (
    <FlatList
      data={titles.data.items}
      keyExtractor={(t) => t.id}
      onRefresh={titles.refetch}
      refreshing={false}
      contentContainerStyle={{ padding: space.md, paddingBottom: insets.bottom + space.lg }}
      ListHeaderComponent={<View style={{ paddingBottom: space.sm }}>{create}</View>}
      renderItem={({ item: t }) => (
        <Row
          label={`${t.name}, ${t.status.replace('_', ' ')}`}
          onPress={() => router.push({ pathname: '/publisher/title/[id]', params: { id: t.id } })}
          left={<Thumb card={t} />}
          title={t.name}
          lines={[t.kind === 'movie' ? 'Movie' : `Web series · ${t.episodeCount} episode${t.episodeCount === 1 ? '' : 's'}`]}
          below={<View style={{ marginTop: 4 }}><Badge status={t.status} /></View>}
          right={<Icon name="next" size={18} />}
        />
      )}
    />
  )
}
