import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../../components/Icon'
import { ReasonForm } from '../../../components/Decide'
import { Hero, Thumb } from '../../../components/Poster'
import { Button, ErrorText, goBack, LoadError, Loading, Message, OverHeader, Row, Tags, Txt } from '../../../components/ui'
import { useAdminAction, useReviews, type Review } from '../../../lib/admin'
import { useFresh } from '../../../lib/fresh'
import { colors, space } from '../../../lib/theme'
import { ago } from '../../../lib/time'

const REASONS = ['The age rating is too low.', 'This looks copied from someone else.', 'The poster does not fit the title.', 'The sound or picture is broken.', 'This breaks the publisher rules.']

/** Episodes opened since the app started, so an admin can see what is left to watch. */
const opened = new Set<string>()

export default function ReviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const reviews = useFresh(useReviews())
  const review = reviews.data?.items.find((r) => r.id === id)
  return (
    <View style={{ flex: 1 }}>
      {review ? (
        <Body review={review} />
      ) : reviews.isPending ? (
        <Loading />
      ) : reviews.data ? (
        <Message icon="check" title="Nothing to decide here" body="This was already reviewed, or the publisher took it back." action={<Button label="Back" kind="secondary" onPress={goBack} />} />
      ) : (
        <LoadError error={reviews.error!} retry={reviews.refetch} />
      )}
      <OverHeader />
    </View>
  )
}

function Body({ review: r }: { review: Review }) {
  const insets = useSafeAreaInsets()
  const act = useAdminAction()
  const [rejecting, setRejecting] = useState(false)
  const [, redraw] = useState(0)
  const { title, episodes } = r
  const isMovie = title.kind === 'movie'
  const seen = episodes.filter((e) => opened.has(e.id)).length
  const watch = (id: string) => {
    opened.add(id)
    redraw((n) => n + 1)
    router.push({ pathname: '/watch/[id]', params: { id: title.id, episode: id, preview: '1' } })
  }
  const decide = (path: string, body?: object) => act.mutate({ path: `/admin/reviews/${r.id}/${path}`, body }, { onSuccess: goBack })

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: space.lg, gap: space.lg }}>
        <Hero card={title}>
          <Txt size="display" accessibilityRole="header">{title.name}</Txt>
          <Tags items={[isMovie ? 'Movie' : 'Web series', title.genre, title.language, title.ageRating]} />
          <Txt style={{ color: colors.soft }}>{title.synopsis}</Txt>
          <Txt size="small" muted>Sent by {r.publisher.name} ({r.publisher.email}), {ago(r.submittedAt).toLowerCase()}. They confirmed they have the rights.</Txt>
        </Hero>
        <View style={{ paddingHorizontal: space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <Txt size="heading" accessibilityRole="header">{isMovie ? 'The video' : title.status === 'live' ? 'New episodes' : 'Episodes'}</Txt>
            <Txt size="small" muted>{seen} of {episodes.length} opened</Txt>
          </View>
          {title.status === 'live' && <Txt style={{ color: colors.soft }}>This series is already live. Only these episodes need a decision.</Txt>}
          {episodes.map((e) => (
            <Row
              key={e.id}
              label={`Watch ${e.name}`}
              onPress={() => watch(e.id)}
              left={<Thumb card={title} width={60} />}
              title={e.name}
              lines={[`${isMovie ? '' : `S${e.season} E${e.number} · `}${Math.round(e.durationMs / 1000)}s · ${e.isFree ? 'Free' : 'Needs a plan'}`]}
              right={<Icon name={opened.has(e.id) ? 'check' : 'play'} color={opened.has(e.id) ? colors.green : colors.lilac} size={20} />}
            />
          ))}
        </View>
      </ScrollView>
      <View style={{ backgroundColor: colors.nav, borderTopWidth: 1, borderTopColor: colors.line, padding: space.md, paddingTop: 14, paddingBottom: insets.bottom + 14, gap: 10 }}>
        {rejecting ? (
          <ReasonForm
            title="What needs to change?"
            presets={REASONS}
            confirmLabel="Send back"
            busy={act.isPending}
            error={act.error?.message}
            onCancel={() => setRejecting(false)}
            onConfirm={(reason) => decide('reject', { reason })}
          />
        ) : (
          <>
            <ErrorText>{act.error?.message}</ErrorText>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label="Send back" kind="secondary" disabled={act.isPending} onPress={() => setRejecting(true)} />
              <Button label="Approve and publish" icon="check" busy={act.isPending} style={{ flex: 1 }} onPress={() => decide('approve')} />
            </View>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  )
}
