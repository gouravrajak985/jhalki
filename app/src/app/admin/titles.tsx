import { router } from 'expo-router'
import { View } from 'react-native'
import { AdminList } from '../../components/AdminList'
import { Icon } from '../../components/Icon'
import { Thumb } from '../../components/Poster'
import { Badge } from '../../components/Studio'
import { Row } from '../../components/ui'
import type { AdminTitle } from '../../lib/admin'
import { colors } from '../../lib/theme'

export default function Titles() {
  return (
    <AdminList<AdminTitle>
      what="titles"
      placeholder="Title or publisher"
      filterName="status"
      filters={[{ label: 'All', value: null }, { label: 'Live', value: 'live' }, { label: 'Unpublished', value: 'unpublished' }, { label: 'Removed', value: 'banned' }]}
      row={(t) => (
        <Row
          label={`${t.name}, ${t.status}`}
          onPress={() => router.push({ pathname: '/admin/title/[id]', params: { id: t.id } })}
          left={<Thumb card={t} width={60} />}
          title={t.name}
          lines={[`${t.kind === 'movie' ? 'Movie' : `${t.episodeCount} episodes`} · ${t.publisher.name}`]}
          below={<View style={{ marginTop: 3 }}><Badge status={t.status} /></View>}
          right={t.featured ? <Icon name="star" filled size={18} color={colors.lilac} /> : undefined}
        />
      )}
    />
  )
}
