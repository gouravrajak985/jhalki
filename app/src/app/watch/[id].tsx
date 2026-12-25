import { useQueryClient } from '@tanstack/react-query'
import { router, useIsFocused, useLocalSearchParams } from 'expo-router'
import { usePreventScreenCapture } from 'expo-screen-capture'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef, useState } from 'react'
import { FlatList, Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Artwork, Poster } from '../../components/Poster'
import { Reel } from '../../components/Reel'
import { Button, goBack, IconButton, LoadError, Loading, Message, Tag, Txt } from '../../components/ui'
import { api, ApiError, type Episode, type TitlePage } from '../../lib/api'
import { per, rupees, usePlan } from '../../lib/money'
import { useMe, usePlayback, useTitle } from '../../lib/queries'
import { space } from '../../lib/theme'

/** Blocks screenshots and screen recording in release builds. */
function BlockCapture() {
  usePreventScreenCapture()
  return null
}
const blockCapture = Platform.OS !== 'web' && !__DEV__

export default function Watch() {
  const { id, episode, preview } = useLocalSearchParams<{ id: string; episode?: string; preview?: string }>()
  const isPreview = preview === '1'
  const page = useTitle(id, isPreview)
  const insets = useSafeAreaInsets()
  const client = useQueryClient()
  const me = useMe().data?.user
  const [current, setCurrent] = useState<string | undefined>(episode)
  const title = page.data?.title
  // Home and the title page stay mounted below. Refresh them after the last position is saved.
  useEffect(
    () => () => {
      setTimeout(() => {
        client.invalidateQueries({ queryKey: ['home'] })
        client.invalidateQueries({ queryKey: ['title', id] })
      }, 500)
    },
    [client, id],
  )
  return (
    <View style={{ flex: 1, backgroundColor: '#000000' }}>
      <StatusBar hidden />
      {blockCapture && <BlockCapture />}
      {page.isPending ? (
        <Loading />
      ) : page.data ? (
        <Pager page={page.data} startEpisode={episode} preview={isPreview} onEpisode={setCurrent} />
      ) : (
        <LoadError error={page.error} retry={page.refetch} />
      )}
      <View style={[styles.top, { top: insets.top + 12 }]}>
        <IconButton icon="back" label="Back" onPress={goBack} />
        {isPreview ? (
          <Tag>Preview, not public</Tag>
        ) : title && me && me.id !== title.publisherId && (
          <IconButton
            icon="flag"
            label="Report this video"
            onPress={() => router.push({ pathname: '/report', params: { titleId: title.id, title: title.name, episodeId: current, publisherId: title.publisherId, publisher: title.publisherName } })}
          />
        )}
      </View>
    </View>
  )
}

const viewability = { itemVisiblePercentThreshold: 60 }

function Pager({ page, startEpisode, preview, onEpisode }: { page: TitlePage; startEpisode?: string; preview: boolean; onEpisode: (id?: string) => void }) {
  // Nothing plays behind another page, such as the report form.
  const focused = useIsFocused()
  // Fixed when the screen opens. Saving progress refreshes the title, which must not move the viewer.
  const [start] = useState(() => {
    const index = Math.max(0, page.episodes.findIndex((e) => e.id === (startEpisode ?? page.title.resume?.episodeId)))
    const resume = page.title.resume
    return { index, ms: resume && resume.episodeId === page.episodes[index]?.id ? resume.positionMs : 0 }
  })
  const [index, setIndex] = useState(start.index)
  const [height, setHeight] = useState(0)
  const [scrubbing, setScrubbing] = useState(false)
  const list = useRef<FlatList<Episode>>(null)
  const shown = page.episodes[index]?.id
  useEffect(() => onEpisode(shown), [onEpisode, shown])

  // Where each episode was left, for swiping back to it.
  const positions = useRef<Record<string, number>>({ [page.episodes[start.index]?.id ?? '']: start.ms })

  // FlatList does not allow this handler to change, so it is created once.
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
    const first = viewableItems[0]?.index
    if (first != null) setIndex(first)
  })

  return (
    <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      {height > 0 && (
        <FlatList
          key={height}
          ref={list}
          data={page.episodes}
          keyExtractor={(e) => e.id}
          pagingEnabled
          scrollEnabled={!scrubbing}
          showsVerticalScrollIndicator={false}
          initialScrollIndex={index}
          getItemLayout={(_, i) => ({ length: height, offset: height * i, index: i })}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={viewability}
          renderItem={({ item, index: i }) => (
            <View style={{ height }}>
              <EpisodePage
                page={page}
                preview={preview}
                episode={item}
                active={i === index && focused}
                near={Math.abs(i - index) <= 1}
                startMs={positions.current[item.id] ?? 0}
                onPosition={(ms) => {
                  positions.current[item.id] = ms
                }}
                last={i === page.episodes.length - 1}
                onGo={(step) => list.current?.scrollToIndex({ index: i + step, animated: true })}
                first={i === 0}
                onScrubbing={setScrubbing}
              />
            </View>
          )}
        />
      )}
    </View>
  )
}

function EpisodePage(props: {
  page: TitlePage
  preview: boolean
  episode: Episode
  active: boolean
  near: boolean
  startMs: number
  onPosition: (ms: number) => void
  last: boolean
  first: boolean
  onGo: (step: 1 | -1) => void
  onScrubbing: (active: boolean) => void
}) {
  const { page, episode, active, near } = props
  const { title } = page
  const playback = usePlayback(episode.id, near)

  function onProgress(positionMs: number, finished: boolean, watchedMs: number) {
    props.onPosition(finished ? 0 : positionMs)
    if (props.preview) return
    // Losing one saved position is not worth interrupting the video.
    api('PUT', `/episodes/${episode.id}/progress`, { positionMs, finished, watchedMs }).catch(() => {})
  }

  // It may have failed while waiting off screen, so try again when the viewer reaches it.
  const { refetch, isError } = playback
  useEffect(() => {
    if (active && isError) refetch()
    // Only on arrival. Reacting to the error itself would ask again and again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  if (!near) return null
  const error = playback.error
  if (!playback.data && error instanceof ApiError && error.status === 402) {
    return <Locked title={title} number={episode.number} />
  }
  if (!playback.data) return error ? <LoadError error={error} retry={playback.refetch} /> : <Loading />

  const isMovie = title.kind === 'movie'
  return (
    <Reel
      // A new link means a new player.
      key={playback.data.url}
      playback={playback.data}
      active={active}
      startMs={props.startMs}
      title={title.name}
      subtitle={isMovie ? `${title.genre} · ${title.ageRating}` : `S${episode.season} E${episode.number} · ${episode.name}`}
      onEnd={() => !props.last && props.onGo(1)}
      onPrevious={props.first ? undefined : () => props.onGo(-1)}
      onNext={props.last ? undefined : () => props.onGo(1)}
      onProgress={onProgress}
      onScrubbing={props.onScrubbing}
      onReload={playback.refetch}
      endCard={
        props.last
          ? (replay) => (
              <View style={{ gap: space.md }}>
                <Txt size="display">The end</Txt>
                <Button label="Watch again" icon="refresh" onPress={replay} />
                {page.more.length > 0 && (
                  <View style={{ gap: 14, paddingTop: space.md }}>
                    <Txt size="heading">More like this</Txt>
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                      {page.more.slice(0, 3).map((card) => <Poster key={card.id} card={card} width={104} />)}
                    </View>
                  </View>
                )}
              </View>
            )
          : undefined
      }
    />
  )
}

function Locked({ title, number }: { title: TitlePage['title']; number: number }) {
  const { data } = usePlan()
  const cheapest = data && [...data.plans].sort((a, b) => a.amount - b.amount)[0]
  return (
    <View style={{ flex: 1 }}>
      <View style={[StyleSheet.absoluteFill, { opacity: 0.35 }]}><Artwork card={title} /></View>
      <Message
        icon="lock"
        title={title.kind === 'movie' ? 'This movie needs a plan' : `Episode ${number} needs a plan`}
        body={cheapest ? `Watch every episode from ${rupees(cheapest.amount)} a ${per[cheapest.period]}.` : 'Free episodes are open to everyone.'}
        action={
          <View style={{ gap: 10, width: '100%', maxWidth: 280, marginTop: space.sm }}>
            <Button label="See plans" onPress={() => router.push('/plan')} />
            <Button label="Back to episodes" kind="secondary" onPress={goBack} />
          </View>
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  top: { position: 'absolute', left: space.md, right: space.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', pointerEvents: 'box-none' },
})
