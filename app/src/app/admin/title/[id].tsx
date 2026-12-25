import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ReasonForm } from '../../../components/Decide'
import { Hero } from '../../../components/Poster'
import { Reports } from '../../../components/Reports'
import { Badge } from '../../../components/Studio'
import { Button, ErrorText, LinkRow, LoadError, Loading, Note, OverHeader, Tags, Txt } from '../../../components/ui'
import { useAdminAction, useAdminTitle } from '../../../lib/admin'
import { useFresh } from '../../../lib/fresh'
import { colors, space } from '../../../lib/theme'

const REASONS = ['Copyright complaint.', 'The age rating is wrong.', 'This breaks the publisher rules.']

export default function AdminTitleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const insets = useSafeAreaInsets()
  const page = useFresh(useAdminTitle(id))
  const act = useAdminAction()
  const [asking, setAsking] = useState<'unpublish' | 'ban' | null>(null)
  const t = page.data?.title

  const setStatus = (action: 'unpublish' | 'ban' | 'restore', reason?: string) =>
    act.mutate({ path: `/admin/titles/${id}/status`, body: { action, ...(reason ? { reason } : {}) } }, { onSuccess: () => setAsking(null) })
  const down = t?.status === 'unpublished' || t?.status === 'banned'

  return (
    <View style={{ flex: 1 }}>
      {!t ? (
        page.isPending ? <Loading /> : <LoadError error={page.error!} retry={page.refetch} />
      ) : (
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + space.xl, gap: space.lg }}>
            <Hero card={t}>
              <Badge status={t.status} />
              <Txt size="display" accessibilityRole="header">{t.name}</Txt>
              <Tags items={[t.kind === 'movie' ? 'Movie' : `${t.episodeCount} episodes`, t.genre, t.language, t.ageRating]} />
              <Txt style={{ color: colors.soft }}>{t.synopsis}</Txt>
              {t.statusReason && <Note color={colors.danger} title={t.status === 'banned' ? 'Removed' : 'Unpublished'}>{t.statusReason}</Note>}
            </Hero>
            {page.data!.reports.length > 0 && (
              <View style={{ paddingHorizontal: space.md }}>
                <Reports
                  reports={page.data!.reports}
                  busy={act.isPending}
                  onDismiss={(ids) => act.mutate({ path: '/admin/reports/dismiss', body: { ids } })}
                  onWatch={(episode) => router.push({ pathname: '/watch/[id]', params: { id: t.id, preview: '1', episode } })}
                />
              </View>
            )}
            <View style={{ paddingHorizontal: space.md }}>
              <LinkRow icon="play" title="Watch it" onPress={() => router.push({ pathname: '/watch/[id]', params: { id: t.id, preview: '1' } })} />
              <LinkRow icon="profile" title={t.publisher.name} label={`Publisher ${t.publisher.name}`} onPress={() => router.push({ pathname: '/admin/person/[id]', params: { id: t.publisher.id } })} />
            </View>
            {t.publisher.banned && <Txt style={{ paddingHorizontal: space.md, color: colors.danger }}>The publisher is banned, so viewers cannot see this title.</Txt>}
            <View style={{ paddingHorizontal: space.md, gap: 10 }}>
              {asking ? (
                <ReasonForm
                  key={asking}
                  title={asking === 'ban' ? 'Why remove it?' : 'Why unpublish it?'}
                  presets={REASONS}
                  confirmLabel={asking === 'ban' ? 'Remove title' : 'Unpublish title'}
                  busy={act.isPending}
                  error={act.error?.message}
                  onCancel={() => setAsking(null)}
                  onConfirm={(reason) => setStatus(asking, reason)}
                />
              ) : (
                <>
                  <ErrorText>{act.error?.message}</ErrorText>
                  {t.status === 'live' && (
                    <>
                      <Button
                        label={t.featured ? 'Take off the Home banner' : 'Put on the Home banner'}
                        icon="star"
                        kind={t.featured ? 'secondary' : 'primary'}
                        disabled={act.isPending}
                        onPress={() => act.mutate({ path: `/admin/titles/${id}/featured`, body: { featured: !t.featured } })}
                      />
                      <Button label="Unpublish for now" kind="secondary" disabled={act.isPending} onPress={() => setAsking('unpublish')} />
                    </>
                  )}
                  {down && <Button label="Put it back live" icon="refresh" busy={act.isPending} onPress={() => setStatus('restore')} />}
                  {(t.status === 'live' || t.status === 'unpublished') && (
                    <Button label="Remove for breaking rules" kind="danger" disabled={act.isPending} onPress={() => setAsking('ban')} />
                  )}
                </>
              )}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
      <OverHeader />
    </View>
  )
}
