import { Image } from 'expo-image'
import { useMemo, useRef, useState } from 'react'
import { PanResponder, StyleSheet, Text, View } from 'react-native'
import type { Previews } from '../lib/api'
import { space } from '../lib/theme'

const STRIP_FRAME = 36

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** One picture cut out of the sheets. Every sheet stays mounted, so moving between them does not flicker. */
function Frame({ previews: p, ms, width }: { previews: Previews; ms: number; width: number }) {
  const index = Math.min(p.count - 1, Math.max(0, Math.floor((ms / 1000) * p.perSecond)))
  const perSheet = p.columns * p.rows
  const cell = index % perSheet
  const height = (width * p.height) / p.width
  return (
    <View style={{ width, height, overflow: 'hidden', backgroundColor: '#000000' }}>
      {p.sheets.map((sheet, i) => (
        <Image
          key={sheet}
          source={sheet}
          contentFit="fill"
          style={{
            position: 'absolute',
            left: -(cell % p.columns) * width,
            top: -Math.floor(cell / p.columns) * height,
            width: width * p.columns,
            height: height * p.rows,
            opacity: i === Math.floor(index / perSheet) ? 1 : 0,
          }}
        />
      ))}
    </View>
  )
}

export function Timeline(props: {
  positionMs: number
  durationMs: number
  previews: Previews
  onSeek: (ms: number) => void
  onScrubbing: (active: boolean) => void
}) {
  const { positionMs, durationMs, previews } = props
  const [width, setWidth] = useState(0)
  const [scrubMs, setScrubMs] = useState<number | null>(null)

  // The gesture handlers are created once, so they read the newest values from here.
  const live = useRef({ ...props, width, left: 0 })
  // eslint-disable-next-line react-hooks/refs
  Object.assign(live.current, props, { width })

  const pan = useMemo(() => {
    const at = (pageX: number) => {
      const { left, width, durationMs } = live.current
      return Math.min(1, Math.max(0, (pageX - left) / (width || 1))) * durationMs
    }
    const end = (ms: number | null) => {
      if (ms !== null) live.current.onSeek(ms)
      setScrubMs(null)
      live.current.onScrubbing(false)
    }
    // The handlers run on touch, never while drawing.
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // Keep the drag, even when the finger drifts up or down.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: ({ nativeEvent: e }) => {
        live.current.left = e.pageX - e.locationX
        live.current.onScrubbing(true)
        setScrubMs(at(e.pageX))
      },
      onPanResponderMove: ({ nativeEvent: e }) => setScrubMs(at(e.pageX)),
      onPanResponderRelease: ({ nativeEvent: e }) => end(at(e.pageX)),
      onPanResponderTerminate: () => end(null),
    })
  }, [])

  const shown = Math.min(durationMs, scrubMs ?? positionMs)
  const x = width * (shown / durationMs)
  const previewWidth = previews.width
  const frames = Math.max(1, Math.ceil(width / STRIP_FRAME))

  return (
    <View>
      {scrubMs !== null && (
        <View style={styles.scrub}>
          <View style={[styles.preview, { left: Math.min(width - previewWidth, Math.max(0, x - previewWidth / 2)), width: previewWidth }]}>
            <View style={styles.picture}>
              <Frame previews={previews} ms={scrubMs} width={previewWidth} />
            </View>
            <Text style={styles.previewTime}>{clock(scrubMs)}</Text>
          </View>
          <View style={styles.strip}>
            {Array.from({ length: frames }, (_, i) => (
              <Frame key={i} previews={previews} ms={((i + 0.5) / frames) * durationMs} width={width / frames} />
            ))}
            <View style={[styles.playhead, { left: Math.min(width - 3, Math.max(0, x - 1.5)) }]} />
          </View>
        </View>
      )}
      <View
        {...pan.panHandlers}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Timeline"
        accessibilityValue={{ text: `${clock(shown)} of ${clock(durationMs)}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const step = e.nativeEvent.actionName === 'increment' ? 5000 : -5000
          props.onSeek(Math.min(durationMs, Math.max(0, positionMs + step)))
        }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={styles.touch}
      >
        <View style={[styles.track, styles.untouchable]}>
          <View style={[styles.done, { width: x }]} />
        </View>
        <View style={[styles.knob, styles.untouchable, { left: x - 9 }, scrubMs !== null && { transform: [{ scale: 1.4 }] }]} />
      </View>
      <View style={styles.times}>
        <Text style={styles.time}>{clock(shown)}</Text>
        <Text style={styles.time}>{clock(durationMs)}</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  scrub: { position: 'absolute', left: 0, right: 0, bottom: '100%', gap: space.sm, pointerEvents: 'none' },
  preview: { alignItems: 'center', gap: space.xs },
  picture: { borderRadius: 8, borderWidth: 2, borderColor: '#FFFFFF', overflow: 'hidden' },
  previewTime: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  strip: { flexDirection: 'row', borderRadius: 6, overflow: 'hidden' },
  playhead: { position: 'absolute', top: 0, bottom: 0, width: 3, backgroundColor: '#FFFFFF' },
  // Tall enough to hit easily with a thumb.
  touch: { height: 44, justifyContent: 'center', touchAction: 'none', userSelect: 'none' } as object,
  untouchable: { pointerEvents: 'none' },
  track: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.45)', overflow: 'hidden' },
  done: { height: 5, backgroundColor: '#8478FF' },
  knob: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: '#786AFF' },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -6 },
  time: { color: '#FFFFFF', fontSize: 13.5, fontVariant: ['tabular-nums'] },
})
