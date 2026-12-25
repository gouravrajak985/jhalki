import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../components/Icon'
import { Hero, PosterRow, Thumb } from '../../components/Poster'
import { Button, Chip, ErrorText, LoadError, Loading, Message, OverHeader, Row, Tags, Txt } from '../../components/ui'
import { ApiError, type Episode } from '../../lib/api'
import { useMe, useTitle, useToggleWatchlist } from '../../lib/queries'
import { colors, space } from '../../lib/theme'

export default function TitleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const page = useTitle(id)
  const toggle = useToggleWatchlist(id)
  const me = useMe().data
  const hasPlan = me?.hasPlan ?? false
  const insets = useSafeAreaInsets()
  const [season, setSeason] = useState(1)

  const blocked = page.error instanceof ApiError && page.error.code === 'BLOCKED'
  if (!page.data || blocked) {
    return (
      <View style={{ flex: 1 }}>
        {page.isPending ? (
          <Loading />
        ) : blocked ? (
          <Message icon="block" title="This publisher is blocked" body={page.error!.message} action={<Button label="Go to Home" kind="secondary" onPress={() => router.dismissTo('/')} />} />
        ) : (
          <LoadError error={page.error!} retry={page.refetch} />
        )}
        <OverHeader />
      </View>
    )
  }
  const { title, episodes, more } = page.data
  const seasons = [...new Set(episodes.map((e) => e.season))]
  const shown = seasons.includes(season) ? season : seasons[0]
  const resumed = title.resume && episodes.find((e) => e.id === title.resume!.episodeId)
  const next = resumed ?? episodes[0]
  const watch = (e: Episode) => router.push({ pathname: '/watch/[id]', params: { id: title.id, episode: e.id } })
  const place = next && title.kind === 'series' ? ` S${next.season} E${next.number}` : ''
  const watchLabel = resumed ? `Resume${place}` : place ? `Play${place}` : 'Watch now'

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + space.lg, gap: space.lg }}>
        <Hero card={title}>
          <Txt size="display" accessibilityRole="header">{title.name}</Txt>
          <Tags items={[title.kind === 'movie' ? 'Movie' : 'Web series', title.genre, title.language, title.ageRating]} />
          <View style={{ gap: 10 }}>
            {next && <Button label={watchLabel} icon="play" onPress={() => watch(next)} />}
            <Button
              label={title.inWatchlist ? 'In your watchlist' : 'Watchlist'}
              icon={title.inWatchlist ? 'check' : 'plus'}
              kind="secondary"
              onPress={() => !toggle.isPending && toggle.mutate(!title.inWatchlist)}
            />
          </View>
          <ErrorText>{toggle.error?.message}</ErrorText>
          <Txt style={{ color: colors.soft }}>{title.synopsis}</Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`By ${title.publisherName}. See their titles`}
              hitSlop={8}
              onPress={() => router.push({ pathname: '/by/[id]', params: { id: title.publisherId } })}
              style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, opacity: pressed ? 0.65 : 1 })}
            >
              <Txt numberOfLines={1} style={{ flexShrink: 1 }}><Txt muted>By </Txt><Txt style={{ fontWeight: '600' }}>{title.publisherName}</Txt></Txt>
              <Icon name="next" size={15} />
            </Pressable>
            {me && me.user.id !== title.publisherId && (
              <Button
                small
                label="Report"
                icon="flag"
                kind="secondary"
                onPress={() => router.push({ pathname: '/report', params: { titleId: title.id, title: title.name, publisherId: title.publisherId, publisher: title.publisherName } })}
              />
            )}
          </View>
        </Hero>

        {title.kind === 'series' && (
          <View style={{ paddingHorizontal: space.md }}>
            <Txt size="heading" accessibilityRole="header" style={{ marginBottom: 12 }}>Episodes</Txt>
            {seasons.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingVertical: 4 }}>
                {seasons.map((s) => <Chip key={s} label={`Season ${s}`} selected={s === shown} onPress={() => setSeason(s)} />)}
              </ScrollView>
            )}
            {episodes.filter((e) => e.season === shown).map((e) => (
              <Row
                key={e.id}
                label={`Episode ${e.number}, ${e.name}, ${Math.round(e.durationMs / 1000)} seconds, ${hasPlan ? 'open' : e.isFree ? 'free' : 'needs a plan'}`}
                onPress={() => watch(e)}
                left={<Thumb card={title} />}
                title={e.name}
                lines={[`S${e.season} E${e.number} · ${Math.round(e.durationMs / 1000)}s`]}
                right={
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {e.isFree && !hasPlan && <Txt style={{ color: colors.lilac, fontWeight: '600' }}>Free</Txt>}
                    <Icon name={e.isFree || hasPlan ? 'play' : 'lock'} color={colors.lilac} size={19} />
                  </View>
                }
              />
            ))}
          </View>
        )}
        {more.length > 0 && <PosterRow name="More like this" items={more} />}
      </ScrollView>
      <OverHeader logo />
    </View>
  )
}
