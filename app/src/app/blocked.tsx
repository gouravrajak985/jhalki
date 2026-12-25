import { FlatList } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, ErrorText, LoadError, Loading, Message, Row } from '../components/ui'
import { useFresh } from '../lib/fresh'
import { useBlock, useBlocked } from '../lib/safety'
import { space } from '../lib/theme'

export default function Blocked() {
  const insets = useSafeAreaInsets()
  const list = useFresh(useBlocked())
  const block = useBlock()
  if (list.isPending) return <Loading />
  if (!list.data) return <LoadError error={list.error} retry={list.refetch} />
  return (
    <FlatList
      data={list.data.items}
      keyExtractor={(p) => p.id}
      contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: insets.bottom + space.md, flexGrow: 1 }}
      ListHeaderComponent={<ErrorText>{block.error?.message}</ErrorText>}
      ListEmptyComponent={<Message icon="block" title="Nobody is blocked" body="To block a publisher, open one of their titles and press their name." />}
      renderItem={({ item }) => (
        <Row
          title={item.name}
          right={
            <Button
              small
              label="Unblock"
              kind="secondary"
              busy={block.isPending && block.variables.id === item.id}
              onPress={() => block.mutate({ id: item.id, block: false })}
            />
          }
        />
      )}
    />
  )
}
