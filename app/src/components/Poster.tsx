import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { Link } from 'expo-router'
import type { ReactElement, ReactNode } from 'react'
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Card } from '../lib/api'
import { API_URL } from '../lib/config'
import { colors, DISPLAY, space, useAppWidth } from '../lib/theme'
import { Txt } from './ui'

type Art = Pick<Card, 'name' | 'posterUrl' | 'posterColors'>

/** The uploaded poster, or coloured artwork with the name when there is none. */
export function Artwork({ card, nameSize }: { card: Art; nameSize?: number }) {
  if (card.posterUrl) {
    return <Image source={API_URL + card.posterUrl} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition={{ top: '35%', left: '50%' }} transition={150} />
  }
  return (
    <LinearGradient colors={card.posterColors} style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', padding: 10 }]}>
      {nameSize && (
        <Text numberOfLines={4} style={{ color: '#FFFFFF', fontFamily: DISPLAY, fontSize: nameSize, lineHeight: nameSize * 1.25, textTransform: 'uppercase' }}>
          {card.name}
        </Text>
      )}
    </LinearGradient>
  )
}

export const Thumb = ({ card, width = 72, children }: { card: Art; width?: number; children?: ReactNode }) => (
  <View style={{ width, height: (width * 4) / 3, borderRadius: 9, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
    <Artwork card={card} />
    {children}
  </View>
)

/** Artwork across the top of a page that sinks into black, with content over its lower part. */
export function Hero({ card, height, children }: { card: Art; /** Fixed height, for a carousel. */ height?: number; children: ReactNode }) {
  const art = useHeroHeight()
  return (
    <View style={{ height, minHeight: art, paddingTop: height ? 0 : art * 0.5, justifyContent: 'flex-end' }}>
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: art }}>
        <Artwork card={card} />
        <LinearGradient colors={['rgba(8,8,11,0.5)', 'rgba(8,8,11,0)']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 110 }} />
        <LinearGradient
          colors={['rgba(8,8,11,0)', 'rgba(8,8,11,0.55)', colors.bg]}
          locations={[0.3, 0.6, 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View style={{ paddingHorizontal: space.md, gap: 14 }}>{children}</View>
    </View>
  )
}
export function useHeroHeight() {
  const { height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  return Math.min((useAppWidth() * 4) / 3 + insets.top, height * 0.72)
}

export function Poster({ card, width }: { card: Card; width: number }) {
  const { resume } = card
  return (
    <Link
      href={
        resume
          ? { pathname: '/watch/[id]', params: { id: card.id, episode: resume.episodeId } }
          : { pathname: '/title/[id]', params: { id: card.id } }
      }
      asChild
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${resume ? 'Continue ' : ''}${card.name}, ${card.kind === 'movie' ? 'movie' : 'web series'}`}
        style={{ width }}
      >
        <View style={{ width, height: (width * 4) / 3, borderRadius: 12, overflow: 'hidden', marginBottom: 8 }}>
          <Artwork card={card} nameSize={width / 7} />
          <View style={styles.edge} />
          {resume && (
            <View style={styles.track}>
              <View style={{ height: 4, width: `${resume.progress * 100}%`, backgroundColor: '#8478FF' }} />
            </View>
          )}
        </View>
        <Txt numberOfLines={2} style={{ fontSize: 14.5, lineHeight: 19, fontWeight: '600' }}>{card.name}</Txt>
        <Txt size="small" muted numberOfLines={1}>
          {resume && card.kind === 'series' ? `S${resume.season} E${resume.number}` : `${card.genre} · ${card.language}`}
        </Txt>
      </Pressable>
    </Link>
  )
}

export function PosterRow({ name, items }: { name: string; items: Card[] }) {
  return (
    <View style={{ gap: 14 }}>
      <Txt size="heading" accessibilityRole="header" style={{ paddingHorizontal: space.md }}>{name}</Txt>
      <FlatList
        horizontal
        data={items}
        keyExtractor={(card) => card.id}
        renderItem={({ item }) => <Poster card={item} width={132} />}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 12, paddingHorizontal: space.md }}
      />
    </View>
  )
}

export function PosterGrid({ items, header }: { items: Card[]; header?: ReactElement }) {
  const width = useAppWidth()
  const columns = Math.max(2, Math.floor(width / 210))
  const posterWidth = Math.floor((width - space.md * 2 - 12 * (columns - 1)) / columns)
  return (
    <FlatList
      key={columns}
      data={items}
      numColumns={columns}
      keyExtractor={(card) => card.id}
      renderItem={({ item }) => <Poster card={item} width={posterWidth} />}
      ListHeaderComponent={header}
      columnWrapperStyle={{ gap: 12 }}
      contentContainerStyle={{ gap: 20, padding: space.md }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    />
  )
}

const styles = StyleSheet.create({
  edge: { ...StyleSheet.absoluteFill, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(255,255,255,0.3)' },
})
