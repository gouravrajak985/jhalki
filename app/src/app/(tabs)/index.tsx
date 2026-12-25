import { router } from 'expo-router'
import { useState } from 'react'
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Hero, PosterRow, useHeroHeight } from '../../components/Poster'
import { Button, IconButton, LoadError, Loading, Logo, Message, Tags, Txt } from '../../components/ui'
import type { Home } from '../../lib/api'
import { useHome, useMe, useToggleWatchlist, useWatchlist } from '../../lib/queries'
import { colors, space, useAppWidth } from '../../lib/theme'

export default function HomeScreen() {
  const insets = useSafeAreaInsets()
  const home = useHome()
  const me = useMe()
  const [refreshing, setRefreshing] = useState(false)
  const [scrolled, setScrolled] = useState(false)

  if (home.isPending) return <Loading />
  if (!home.data) return <LoadError error={home.error} retry={home.refetch} />
  const { featured, rows } = home.data
  const unread = me.data?.unreadNotifications ?? 0

  async function refresh() {
    setRefreshing(true)
    await Promise.all([home.refetch(), me.refetch()])
    setRefreshing(false)
  }
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        scrollEventThrottle={32}
        onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > 60)}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.text} />}
        contentContainerStyle={{ gap: space.lg, paddingBottom: space.lg, flexGrow: 1, paddingTop: featured.length ? 0 : insets.top + 72 }}
      >
        {featured.length > 0 && <Banner items={featured} />}
        {rows.map((row) => <PosterRow key={row.id} name={row.name} items={row.items} />)}
        {rows.length === 0 && <Message icon="film" title="Nothing here yet" body="New movies and web series will appear here." />}
      </ScrollView>
      <View style={[styles.header, { paddingTop: insets.top }, scrolled && { backgroundColor: colors.slate }]}>
        <Logo />
        <Txt size="title" style={{ flex: 1 }}>Jhalki</Txt>
        <IconButton icon="bell" label={`Notifications, ${unread} unread`} dot={unread > 0} onPress={() => router.push('/notifications')} />
        <IconButton icon="profile" label="Profile" onPress={() => router.navigate('/profile')} />
      </View>
    </View>
  )
}

function Banner({ items }: { items: Home['featured'] }) {
  const width = useAppWidth()
  const height = useHeroHeight()
  const [page, setPage] = useState(0)
  const saved = useWatchlist()
  return (
    <View style={{ gap: 14 }}>
      <FlatList
        horizontal
        pagingEnabled
        data={items}
        keyExtractor={(card) => card.id}
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        scrollEventThrottle={32}
        onScroll={(e) => setPage(Math.min(items.length - 1, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / width))))}
        renderItem={({ item }) => (
          <View style={{ width }}>
            <Hero card={item} height={height}>
              <Tags items={[item.kind === 'movie' ? 'Movie' : 'Web series', item.genre, item.language, item.ageRating]} />
              <Txt size="display" numberOfLines={2}>{item.name}</Txt>
              <Txt numberOfLines={2} style={{ color: colors.soft, marginTop: -6 }}>{item.synopsis}</Txt>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button label="Watch now" icon="play" onPress={() => router.push({ pathname: '/title/[id]', params: { id: item.id } })} />
                <Save id={item.id} saved={!!saved.data?.items.some((t) => t.id === item.id)} />
              </View>
            </Hero>
          </View>
        )}
      />
      <View style={styles.dots} accessibilityLabel={`Featured ${page + 1} of ${items.length}`}>
        {items.map((card, i) => (
          <View key={card.id} style={[styles.dot, i === page && { backgroundColor: '#9084FF', width: 24 }]} />
        ))}
      </View>
    </View>
  )
}

function Save({ id, saved }: { id: string; saved: boolean }) {
  const toggle = useToggleWatchlist(id)
  return (
    <Button
      label="Watchlist"
      icon={(toggle.isPending ? toggle.variables : saved) ? 'check' : 'plus'}
      kind="secondary"
      onPress={() => !toggle.isPending && toggle.mutate(!saved)}
    />
  )
}

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.md, paddingVertical: 12, pointerEvents: 'box-none' },
  dots: { flexDirection: 'row', gap: 7, justifyContent: 'center' },
  dot: { height: 7, width: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.33)' },
})
