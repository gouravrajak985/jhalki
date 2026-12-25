import { router } from 'expo-router'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../components/Icon'
import { Artwork, Thumb } from '../../components/Poster'
import { LinkRow, LoadError, Loading, Row, Tag, Txt } from '../../components/ui'
import { useOverview, useReported, useRequests, useReviews, type Review } from '../../lib/admin'
import { useFresh } from '../../lib/fresh'
import { rupees } from '../../lib/money'
import { reasonNames } from '../../lib/safety'
import { colors, space } from '../../lib/theme'
import { age } from '../../lib/time'

const handle = (pageUrl: string) => pageUrl.replace(/^https:\/\/www\.(instagram|youtube)\.com\//, '').replace(/\/$/, '')

export default function Desk() {
  const insets = useSafeAreaInsets()
  const overview = useFresh(useOverview())
  const reviews = useFresh(useReviews())
  const requests = useFresh(useRequests())
  const reported = useFresh(useReported())
  const failed = [overview, reviews, requests, reported].find((q) => q.isError && !q.data)
  const refresh = () => {
    overview.refetch()
    reviews.refetch()
    requests.refetch()
    reported.refetch()
  }
  if (failed) return <LoadError error={failed.error!} retry={refresh} />
  if (!overview.data || !reviews.data || !requests.data || !reported.data) return <Loading />
  const titles = reviews.data.items
  const people = requests.data.items
  const reports = reported.data.items
  const waiting = titles.length + people.length + reports.length
  // The first two lists are oldest first.
  const oldest = [titles[0]?.submittedAt, people[0]?.createdAt, ...reports.map((r) => r.since)].filter(Boolean).sort()[0]

  return (
    <ScrollView
      refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} tintColor={colors.text} />}
      contentContainerStyle={{ paddingVertical: space.lg, paddingBottom: insets.bottom + space.xl, gap: space.xl - 8 }}
    >
      <View style={{ paddingHorizontal: space.md }}>
        <Txt size="display" accessibilityRole="header">{waiting ? `${waiting} waiting for you` : 'All caught up'}</Txt>
        <Txt style={{ color: colors.soft }}>
          {oldest ? `The oldest has waited ${age(oldest)}.` : 'New titles, publisher requests and reports will show up here.'}
        </Txt>
      </View>

      {reports.length > 0 && (
        <View style={{ paddingHorizontal: space.md }}>
          <Txt size="heading" accessibilityRole="header">Reported</Txt>
          {reports.map((r) => (
            <Row
              key={r.id}
              onPress={() => router.push({ pathname: r.kind === 'title' ? '/admin/title/[id]' : '/admin/person/[id]', params: { id: r.id } })}
              left={r.art && <Thumb card={r.art} width={54} />}
              title={r.name}
              lines={[r.reasons.slice(0, 2).map((reason) => reasonNames[reason]).join(' · '), `${r.kind === 'person' ? 'Publisher, reported' : 'Reported'} ${r.count === 1 ? 'once' : `${r.count} times`}`]}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  {r.urgent ? <Tag color={colors.danger}>Urgent</Tag> : <Txt size="small" muted>{age(r.since)}</Txt>}
                  <Icon name="next" size={18} />
                </View>
              }
            />
          ))}
        </View>
      )}

      {titles.length > 0 && (
        <View style={{ gap: 14 }}>
          <Txt size="heading" accessibilityRole="header" style={{ paddingHorizontal: space.md }}>To review</Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingHorizontal: space.md }}>
            {titles.map((r) => <ReviewPoster key={r.id} review={r} />)}
          </ScrollView>
        </View>
      )}

      {people.length > 0 && (
        <View style={{ paddingHorizontal: space.md }}>
          <Txt size="heading" accessibilityRole="header">Want to publish</Txt>
          {people.map((p) => (
            <Row
              key={p.id}
              onPress={() => router.push({ pathname: '/admin/request/[id]', params: { id: p.id } })}
              title={p.name}
              lines={[`${p.platform === 'youtube' ? 'YouTube' : 'Instagram'} · ${handle(p.pageUrl)}`]}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <Txt size="small" muted>{age(p.createdAt)}</Txt>
                  <Icon name="next" size={18} />
                </View>
              }
            />
          ))}
        </View>
      )}

      <View style={{ paddingHorizontal: space.md }}>
        <Txt size="heading" accessibilityRole="header">Look after</Txt>
        <LinkRow icon="film" title="Titles" note={`${overview.data.liveTitles} live`} onPress={() => router.push('/admin/titles')} />
        <LinkRow icon="people" title="People" note={String(overview.data.users)} onPress={() => router.push('/admin/people')} />
        <LinkRow icon="rupee" title="Money" note={overview.data.owed ? <Tag>{rupees(overview.data.owed)} to pay</Tag> : undefined} onPress={() => router.push('/admin/money')} />
      </View>
    </ScrollView>
  )
}

function ReviewPoster({ review: r }: { review: Review }) {
  const count = r.episodes.length
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Review ${r.title.name} by ${r.publisher.name}`}
      onPress={() => router.push({ pathname: '/admin/review/[id]', params: { id: r.id } })}
      style={({ pressed }) => ({ width: 196, opacity: pressed ? 0.75 : 1 })}
    >
      <View style={{ width: 196, height: 261, borderRadius: 14, overflow: 'hidden', marginBottom: 10 }}>
        <Artwork card={r.title} nameSize={26} />
        <View style={{ position: 'absolute', left: 10, bottom: 10 }}>
          <Tag>{r.title.status === 'live' ? `${count} new episode${count === 1 ? '' : 's'}` : r.title.kind === 'movie' ? 'Movie' : `Series, ${count} episode${count === 1 ? '' : 's'}`}</Tag>
        </View>
      </View>
      <Txt numberOfLines={1} style={{ fontWeight: '600' }}>{r.title.name}</Txt>
      <Txt size="small" muted numberOfLines={1}>{r.publisher.name} · {age(r.submittedAt)}</Txt>
    </Pressable>
  )
}
