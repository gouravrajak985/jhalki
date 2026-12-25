import { useEffect, useState, type ReactElement } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAdminList } from '../lib/admin'
import { useFresh } from '../lib/fresh'
import { space } from '../lib/theme'
import { Chip, LoadError, Loading, Message, SearchField } from './ui'

export function AdminList<T extends { id: string }>(props: {
  what: 'titles' | 'users'
  placeholder: string
  filterName: string
  filters: { label: string; value: string | null }[]
  row: (item: T) => ReactElement
}) {
  const insets = useSafeAreaInsets()
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300)
    return () => clearTimeout(timer)
  }, [text])
  const list = useFresh(useAdminList<T>(props.what, q, filter ? [props.filterName, filter] : null))
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: space.md, paddingBottom: space.sm, gap: 14 }}>
        <SearchField value={text} onChange={setText} placeholder={props.placeholder} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {props.filters.map((f) => <Chip key={f.label} label={f.label} selected={filter === f.value} onPress={() => setFilter(f.value)} />)}
        </View>
      </View>
      {list.isPending ? (
        <Loading />
      ) : !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <FlatList
          data={list.data.pages.flatMap((p) => p.items)}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => props.row(item)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: insets.bottom + space.lg, flexGrow: 1 }}
          onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && list.fetchNextPage()}
          ListEmptyComponent={<Message icon="search" title="Nothing found" body="Try another name or filter." />}
        />
      )}
    </View>
  )
}
