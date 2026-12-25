import { useEventListener } from 'expo'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { useVideoPlayer, VideoView } from 'expo-video'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Playback } from '../lib/api'
import { colors, space } from '../lib/theme'
import { Icon } from './Icon'
import { Timeline } from './Timeline'
import { Button, LoadError, Txt } from './ui'

const SAVE_EVERY_MS = 5000

/** One full-screen video. Neighbours are mounted too, paused, so a swipe starts at once. */
export function Reel(props: {
  playback: Playback
  active: boolean
  startMs: number
  title: string
  subtitle: string
  /** Shown over the last video when it ends. */
  endCard?: (replay: () => void) => ReactNode
  onEnd: () => void
  onPrevious?: () => void
  onNext?: () => void
  /** `watchedMs` is how much was played since the last call. */
  onProgress: (positionMs: number, finished: boolean, watchedMs: number) => void
  onScrubbing: (active: boolean) => void
  onReload: () => void
}) {
  const { playback, active, startMs, onProgress } = props
  const insets = useSafeAreaInsets()
  const [positionMs, setPositionMs] = useState(startMs)
  const [playing, setPlaying] = useState(false)
  const [status, setStatus] = useState<string>('loading')
  const [wantsPlay, setWantsPlay] = useState(true)
  const [started, setStarted] = useState(false)
  const [ended, setEnded] = useState(false)
  const [scrubbing, setScrubbing] = useState(false)

  const player = useVideoPlayer({ uri: playback.url, contentType: 'hls' }, (p) => {
    p.timeUpdateEventInterval = 0.25
  })

  const position = useRef(startMs)
  const lastSaved = useRef(startMs)
  const watched = useRef(0)
  const latest = useRef(onProgress)
  latest.current = onProgress
  const save = (ms: number, finished: boolean) => {
    latest.current(ms, finished, Math.round(watched.current))
    watched.current = 0
  }
  const endedRef = useRef(false)
  endedRef.current = ended

  // Jump to where the viewer stopped, once the video can seek.
  const resumed = useRef(startMs === 0)
  const resume = () => {
    if (resumed.current) return
    resumed.current = true
    player.currentTime = startMs / 1000
  }
  // A new player can be ready before the listener below is attached.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus(player.status)
    if (player.status === 'readyToPlay') resume()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player])

  useEventListener(player, 'statusChange', (e) => {
    setStatus(e.status)
    if (e.status === 'readyToPlay') resume()
  })
  useEventListener(player, 'playingChange', (e) => {
    setPlaying(e.isPlaying)
    if (e.isPlaying) setStarted(true)
  })
  useEventListener(player, 'timeUpdate', (e) => {
    if (!resumed.current) return
    const ms = Math.min(playback.durationMs, Math.round(e.currentTime * 1000))
    // Updates come four times a second. A bigger step is a jump, not watching.
    const step = ms - position.current
    if (active && step > 0 && step < 1000) watched.current += step
    position.current = ms
    setPositionMs(ms)
    if (active && Math.abs(ms - lastSaved.current) >= SAVE_EVERY_MS) {
      lastSaved.current = ms
      save(ms, false)
    }
  })
  useEventListener(player, 'playToEnd', () => {
    if (!active) return
    setEnded(true)
    lastSaved.current = position.current = 0
    save(playback.durationMs, true)
    props.onEnd()
  })

  const shouldPlay = active && wantsPlay && !scrubbing && !ended
  useEffect(() => {
    if (shouldPlay) player.play()
    else player.pause()
  }, [player, shouldPlay])

  // Leaving this video: remember the place, and be ready to play if the viewer swipes back.
  useEffect(() => {
    if (!active) return
    return () => {
      if (!endedRef.current && Math.abs(position.current - lastSaved.current) > 500) {
        lastSaved.current = position.current
        save(position.current, false)
      }
      setWantsPlay(true)
    }
  }, [active])
  useEffect(() => {
    if (active && endedRef.current) replay()
    // Only on arrival, not when the video ends in front of the viewer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  useEffect(() => {
    if (active) Image.prefetch(playback.previews.sheets).catch(() => {})
  }, [active, playback])

  function seek(ms: number) {
    // The very last moment would end the video at once.
    const to = Math.min(ms, playback.durationMs - 200)
    resumed.current = true
    position.current = to
    setPositionMs(to)
    setEnded(false)
    player.currentTime = to / 1000
  }
  function replay() {
    seek(0)
    setWantsPlay(true)
  }

  if (status === 'error') return <LoadError error={new Error('This video could not be played.')} retry={props.onReload} />
  const waiting = shouldPlay && !playing && status === 'loading'
  return (
    <View style={{ flex: 1 }}>
      <VideoView player={player} style={styles.video} contentFit="contain" nativeControls={false} surfaceType="textureView" playsInline />
      {!started && <Image source={playback.posterUrl} style={StyleSheet.absoluteFill} contentFit="contain" />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause' : 'Play'}
        onPress={() => setWantsPlay(!playing)}
        style={[StyleSheet.absoluteFill, styles.center]}
      >
        {waiting ? (
          <ActivityIndicator size="large" color={colors.text} />
        ) : (
          active && !playing && !scrubbing && !ended && (
            <View style={styles.play}>
              <Icon name="play" size={34} />
            </View>
          )
        )}
      </Pressable>
      {ended && props.endCard ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: 'rgba(8,8,11,0.82)', padding: space.md }]}>
          {props.endCard(replay)}
        </View>
      ) : (
        <LinearGradient
          colors={['transparent', 'rgba(0,0,0,0.8)']}
          style={[styles.bottom, { paddingBottom: insets.bottom + space.md }]}
        >
          <View style={{ opacity: scrubbing ? 0 : 1 }}>
            <Txt size="heading" numberOfLines={1}>{props.title}</Txt>
            <Txt numberOfLines={1} style={{ color: colors.soft }}>{props.subtitle}</Txt>
          </View>
          <Timeline
            positionMs={positionMs}
            durationMs={playback.durationMs}
            previews={playback.previews}
            onSeek={seek}
            onScrubbing={(on) => {
              setScrubbing(on)
              props.onScrubbing(on)
            }}
          />
          {(props.onPrevious || props.onNext) && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', opacity: scrubbing ? 0 : 1 }}>
              {props.onPrevious ? <Button small label="Previous" icon="back" kind="secondary" onPress={props.onPrevious} /> : <View />}
              {props.onNext && <Button small label="Next episode" iconAfter="next" kind="secondary" onPress={props.onNext} />}
            </View>
          )}
        </LinearGradient>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  // On web, a video ignores absoluteFill and needs its size spelled out.
  video: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  center: { alignItems: 'center', justifyContent: 'center' },
  play: { width: 78, height: 78, borderRadius: 39, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 60, paddingHorizontal: space.md, gap: space.xs, pointerEvents: 'box-none' },
})
