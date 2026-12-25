import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { PosterGrid } from '../../components/Poster'
import { Button, Chip, Header, LoadError, Loading, Message, SearchField, Txt } from '../../components/ui'
import { useSearch } from '../../lib/queries'
import { space } from '../../lib/theme'

const kinds = [
  { label: 'All', value: null },
  { label: 'Movies', value: 'movie' },
  { label: 'Web series', value: 'series' },
]

export default function Search() {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 300)
    return () => clearTimeout(timer)
  }, [text])
  const results = useSearch(query, kind)

  return (
    <View style={{ flex: 1 }}>
      <Header title="Search" />
      <View style={{ padding: space.md, paddingBottom: 0, gap: 14 }}>
        <SearchField value={text} onChange={setText} placeholder="Movies, web series, languages" />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {kinds.map((k) => <Chip key={k.label} label={k.label} selected={kind === k.value} onPress={() => setKind(k.value)} />)}
        </View>
      </View>
      {results.isPending ? (
        <Loading />
      ) : !results.data ? (
        <LoadError error={results.error} retry={results.refetch} />
      ) : results.data.items.length ? (
        <PosterGrid items={results.data.items} header={<Txt size="heading" accessibilityRole="header">{query ? 'Results' : 'Explore'}</Txt>} />
      ) : (
        <Message
          icon="search"
          title={query ? `No results for "${query}"` : 'Nothing here yet'}
          body={query ? 'Try another title or language.' : undefined}
          action={query ? <Button label="Clear search" kind="secondary" onPress={() => { setText(''); setKind(null) }} /> : undefined}
        />
      )}
    </View>
  )
}
