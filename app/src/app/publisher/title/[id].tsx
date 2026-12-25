import { useQueryClient } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, Switch, TextInput, View } from 'react-native'
import { Icon } from '../../../components/Icon'
import { Artwork, Thumb } from '../../../components/Poster'
import { Badge } from '../../../components/Studio'
import { Button, Check, Chip, ErrorText, FormPage, Glass, IconButton, LoadError, Loading, Note, Txt } from '../../../components/ui'
import { api } from '../../../lib/api'
import { confirm } from '../../../lib/confirm'
import { useFresh } from '../../../lib/fresh'
import {
  canEdit, isConverting, pickAndUploadVideo, pickPoster, useStudioChange, useStudioPage, useUploads,
  type StudioEpisode, type StudioPage,
} from '../../../lib/studio'
import { colors, space } from '../../../lib/theme'

export default function StudioTitleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const page = useFresh(useStudioPage(id))
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  return <Editor page={page.data} />
}

function Editor({ page }: { page: StudioPage }) {
  const { title, episodes } = page
  const client = useQueryClient()
  const change = useStudioChange(title.id)
  const uploads = useUploads()
  const [season, setSeason] = useState(1)
  const [ownsRights, setOwnsRights] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const isMovie = title.kind === 'movie'
  const editable = canEdit(title.status)
  const seasons = [...new Set(episodes.map((e) => e.season))]
  const shownSeason = seasons.includes(season) ? season : seasons[seasons.length - 1]!
  const shown = episodes.filter((e) => e.season === shownSeason)
  const pending = episodes.filter((e) => canEdit(e.status))
  const inReview = title.review?.status === 'pending'
  const canAdd = !isMovie && (editable || title.status === 'live')
  const notReady = pending.filter((e) => uploads[e.id]?.error === null || e.videoStatus !== 'ready')

  const send = (method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: object) =>
    change.mutate(() => api<StudioPage>(method, path, body))

  async function changePoster() {
    change.mutate(async () => (await pickPoster(title.id)) ?? page)
  }
  async function deleteTitle() {
    if (!(await confirm('Delete this title?', `${title.name} and its videos will be deleted. This cannot be undone.`, 'Delete'))) return
    try {
      await api('DELETE', `/publisher/titles/${title.id}`)
      router.back()
      client.removeQueries({ queryKey: ['studio', title.id] })
      client.invalidateQueries({ queryKey: ['studio'], exact: true })
    } catch (e) {
      setDeleteError((e as Error).message)
    }
  }

  return (
    <FormPage>
      <Stack.Screen options={{ title: isMovie ? 'Movie' : 'Web series' }} />
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change poster"
          disabled={!editable}
          onPress={changePoster}
          style={styles.poster}
        >
          <Artwork card={title} />
          {editable && <Txt size="small" style={styles.posterLabel}>{title.posterUrl ? 'Change' : 'Add poster'}</Txt>}
        </Pressable>
        <View style={{ flex: 1, gap: space.sm }}>
          <Txt size="display" numberOfLines={3} style={{ fontSize: 28, lineHeight: 35 }}>{title.name}</Txt>
          <Badge status={title.status} />
          <Txt size="small" muted>{[title.genre, title.language, title.ageRating].join(' · ')}</Txt>
          {editable && (
            <View style={{ flexDirection: 'row' }}>
              <Button label="Edit details" icon="edit" small kind="secondary" onPress={() => router.push({ pathname: '/publisher/edit/[id]', params: { id: title.id } })} />
            </View>
          )}
        </View>
      </View>

      {title.statusReason && (
        <Note color={colors.danger} title={title.status === 'banned' ? 'An admin removed this title' : 'An admin unpublished this title'}>{title.statusReason}</Note>
      )}
      {title.review?.status === 'rejected' && pending.length > 0 && (
        <Note color={colors.danger} title="Changes needed">{title.review.reason ?? ''}</Note>
      )}
      {inReview && (
        <Glass style={{ padding: space.md, gap: space.sm, alignItems: 'flex-start' }}>
          <Txt size="heading">{title.status === 'live' ? 'New episodes are in review' : 'An admin is checking this'}</Txt>
          <Txt style={{ color: colors.soft }}>We will notify you. To change something now, take it back first.</Txt>
          <Button label="Take back" small kind="secondary" busy={change.isPending} onPress={() => send('POST', `/publisher/titles/${title.id}/withdraw`)} />
        </Glass>
      )}

      <View style={{ gap: space.sm }}>
        <Txt size="heading" accessibilityRole="header">{isMovie ? 'Video' : 'Episodes'}</Txt>
        <Txt size="small" muted>Vertical (tall) videos, up to 60 seconds and 500 MB each.</Txt>
        {seasons.length > 1 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {seasons.map((s) => <Chip key={s} label={`Season ${s}`} selected={s === shownSeason} onPress={() => setSeason(s)} />)}
          </View>
        )}
        {shown.map((e, i) => (
          <EpisodeCard
            key={e.id}
            episode={e}
            art={title}
            isMovie={isMovie}
            upload={uploads[e.id]}
            canUp={i > 0 && canEdit(shown[i - 1]!.status)}
            canDown={i < shown.length - 1}
            canDelete={episodes.length > 1}
            onUpload={() => pickAndUploadVideo(client, title.id, e.id)}
            onPreview={() => router.push({ pathname: '/watch/[id]', params: { id: title.id, episode: e.id, preview: '1' } })}
            onChange={(body) => send('PATCH', `/publisher/episodes/${e.id}`, body)}
            onMove={(direction) => send('POST', `/publisher/episodes/${e.id}/move`, { direction })}
            onDelete={async () => {
              if (await confirm('Delete this episode?', `${e.name} and its video will be deleted. This cannot be undone.`, 'Delete')) {
                send('DELETE', `/publisher/episodes/${e.id}`)
              }
            }}
          />
        ))}
        {canAdd && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: space.sm }}>
            <Button label="Add episode" icon="plus" small kind="secondary" disabled={change.isPending} onPress={() => send('POST', `/publisher/titles/${title.id}/episodes`, { season: shownSeason })} />
            <Button
              label="Add season"
              icon="stack"
              small
              kind="secondary"
              disabled={change.isPending}
              onPress={() => {
                const next = seasons[seasons.length - 1]! + 1
                send('POST', `/publisher/titles/${title.id}/episodes`, { season: next })
                setSeason(next)
              }}
            />
          </View>
        )}
      </View>
      <ErrorText>{change.error?.message}</ErrorText>

      {!inReview && pending.length > 0 && (editable || title.status === 'live') && (
        <View style={{ gap: space.sm }}>
          <Check label="I made this or have permission to publish it, including its music" value={ownsRights} onChange={setOwnsRights} />
          <Button
            label={title.status === 'live' ? 'Send new episodes for review' : 'Send for review'}
            icon="send"
            busy={change.isPending}
            disabled={!ownsRights || notReady.length > 0}
            onPress={() => {
              send('POST', `/publisher/titles/${title.id}/submit`, { ownsRights: true })
              // Asked again for every submission.
              setOwnsRights(false)
            }}
          />
          {notReady.length > 0 && (
            <Txt size="small" muted>
              {isMovie ? 'Upload the video first.' : `${notReady.length} episode${notReady.length === 1 ? ' still needs' : 's still need'} a video.`}
            </Txt>
          )}
        </View>
      )}
      {editable && <Button label="Delete title" icon="trash" kind="danger" onPress={deleteTitle} />}
      <ErrorText>{deleteError}</ErrorText>
    </FormPage>
  )
}

function EpisodeCard(props: {
  art: StudioPage['title']
  episode: StudioEpisode
  isMovie: boolean
  upload?: { progress: number; error: string | null }
  canUp: boolean
  canDown: boolean
  canDelete: boolean
  onUpload: () => void
  onPreview: () => void
  onChange: (body: { name?: string; isFree?: boolean }) => void
  onMove: (direction: 'up' | 'down') => void
  onDelete: () => void
}) {
  const { episode: e, isMovie, upload } = props
  const editable = canEdit(e.status)
  const uploading = !!upload && upload.error === null
  const converting = isConverting(e)
  const error = upload?.error ?? (e.videoStatus === 'failed' ? e.videoError : null)

  const state = uploading
    ? `Uploading ${Math.round(upload.progress * 100)}%`
    : converting
      ? 'Converting. You can leave this page.'
      : e.hasVideo
        ? `${Math.round((e.durationMs ?? 0) / 1000)} seconds${e.status === 'live' ? ' · Live' : e.status === 'in_review' ? ' · In review' : ''}`
        : 'No video yet'

  return (
    <View style={styles.episode}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Play ${e.name}`}
        disabled={!e.hasVideo}
        onPress={props.onPreview}
      >
        <Thumb card={props.art} width={66}>
          <View style={[styles.play, !e.hasVideo && { backgroundColor: 'rgba(8,8,11,0.72)' }]}>
            <Icon name={e.hasVideo ? 'play' : 'video'} size={22} />
          </View>
        </Thumb>
      </Pressable>
      <View style={{ flex: 1, gap: 6 }}>
        <View>
          {!isMovie && editable ? (
            <NameInput key={e.name} label={`Name of episode ${e.number}`} name={e.name} onSave={(name) => props.onChange({ name })} />
          ) : (
            <Txt style={{ fontWeight: '600' }} numberOfLines={2}>{e.name}</Txt>
          )}
          <Txt size="small" muted>{isMovie ? state : `S${e.season} E${e.number} · ${state}`}</Txt>
        </View>
        {uploading && (
          <View style={styles.track}><View style={{ height: 4, width: `${upload.progress * 100}%`, backgroundColor: '#8478FF' }} /></View>
        )}
        <ErrorText>{uploading || converting ? null : error}</ErrorText>
        {editable ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
              {!uploading && !converting && (
                <Button label={e.hasVideo ? 'Replace video' : 'Upload video'} icon="upload" small kind={e.hasVideo ? 'secondary' : 'primary'} onPress={props.onUpload} />
              )}
              <View style={{ flex: 1 }} />
              {!isMovie && props.canUp && <IconButton bare icon="up" label={`Move ${e.name} up`} onPress={() => props.onMove('up')} />}
              {!isMovie && props.canDown && <IconButton bare icon="down" label={`Move ${e.name} down`} onPress={() => props.onMove('down')} />}
              {!isMovie && props.canDelete && <IconButton bare icon="trash" label={`Delete ${e.name}`} onPress={props.onDelete} />}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 }}>
              <Txt size="small" style={{ flex: 1, color: colors.soft }}>Free to watch without a plan</Txt>
              <Switch
                accessibilityLabel={`${e.name} is free`}
                value={e.isFree}
                onValueChange={(isFree) => props.onChange({ isFree })}
                trackColor={{ true: colors.violet, false: '#3A3A46' }}
                thumbColor="#FFFFFF"
                // The browser has its own name for this.
                {...{ activeThumbColor: '#FFFFFF' }}
              />
            </View>
          </>
        ) : (
          <Txt size="small" style={{ color: e.isFree ? colors.lilac : colors.muted }}>{e.isFree ? 'Free to watch' : 'Needs a plan'}</Txt>
        )}
      </View>
    </View>
  )
}

function NameInput({ name, label, onSave }: { name: string; label: string; onSave: (name: string) => void }) {
  const [text, setText] = useState(name)
  return (
    <TextInput
      accessibilityLabel={label}
      value={text}
      onChangeText={setText}
      onBlur={() => {
        const next = text.trim()
        if (!next) setText(name)
        else if (next !== name) onSave(next)
      }}
      maxLength={80}
      returnKeyType="done"
      style={styles.name}
    />
  )
}

const styles = StyleSheet.create({
  poster: { width: 126, height: 168, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.field, justifyContent: 'flex-end' },
  posterLabel: { backgroundColor: 'rgba(8,8,11,0.7)', textAlign: 'center', paddingVertical: 7, fontWeight: '600' },
  episode: { flexDirection: 'row', gap: 14, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.2)' },
  play: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(8,8,11,0.28)' },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.2)' },
  name: { color: colors.text, fontSize: 15, fontWeight: '600', minHeight: 36, minWidth: 0, padding: 0, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.18)' },
})
