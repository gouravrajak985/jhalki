import { router, useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PosterGrid } from '../../components/Poster'
import { Button, ErrorText, LoadError, Loading, Message, Txt } from '../../components/ui'
import { confirm } from '../../lib/confirm'
import { useFresh } from '../../lib/fresh'
import { useBlock, usePublisher } from '../../lib/safety'
import { colors, space } from '../../lib/theme'

/** A publisher, as viewers see them. */
export default function PublisherScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const insets = useSafeAreaInsets()
  const page = useFresh(usePublisher(id))
  const block = useBlock()
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const { publisher, blocked, isMe, titles } = page.data

  if (blocked) {
    return (
      <Message
        icon="block"
        title={`You blocked ${publisher.name}`}
        body="You do not see their titles, and you get no news about them. They are not told."
        action={
          <View style={{ gap: 10, width: '100%', maxWidth: 280, marginTop: space.sm }}>
            <Button label="Unblock" busy={block.isPending} onPress={() => block.mutate({ id, block: false })} />
            <Button label="Go to Home" kind="secondary" onPress={() => router.dismissTo('/')} />
            <ErrorText>{block.error?.message}</ErrorText>
          </View>
        }
      />
    )
  }
  return (
    <View style={{ flex: 1, paddingBottom: insets.bottom }}>
      <PosterGrid
        items={titles}
        header={
          <View style={{ gap: 14, paddingTop: space.sm }}>
            <View>
              <Txt size="display" accessibilityRole="header" numberOfLines={3}>{publisher.name}</Txt>
              <Txt style={{ color: colors.soft }}>{titles.length === 1 ? '1 title' : `${titles.length} titles`}</Txt>
            </View>
            {!isMe && (
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button
                  small
                  label="Report"
                  icon="flag"
                  kind="secondary"
                  onPress={() => router.push({ pathname: '/report', params: { publisherId: id, publisher: publisher.name } })}
                />
                <Button
                  small
                  label="Block"
                  icon="block"
                  kind="secondary"
                  busy={block.isPending}
                  onPress={async () => {
                    if (await confirm(`Block ${publisher.name}?`, 'You will not see their titles any more. They are not told, and you can undo it in Settings.', 'Block')) block.mutate({ id, block: true })
                  }}
                />
              </View>
            )}
            <ErrorText>{block.error?.message}</ErrorText>
          </View>
        }
      />
    </View>
  )
}
