import { router } from 'expo-router'
import { View } from 'react-native'
import { PosterGrid } from '../../components/Poster'
import { Button, Header, LoadError, Loading, Message, Txt } from '../../components/ui'
import { useWatchlist } from '../../lib/queries'
import { colors } from '../../lib/theme'

export default function Watchlist() {
  const list = useWatchlist()
  const count = list.data?.items.length ?? 0
  return (
    <View style={{ flex: 1 }}>
      <Header title="Watchlist" />
      {list.isPending ? (
        <Loading />
      ) : !list.data ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : count ? (
        <PosterGrid items={list.data.items} header={<Txt style={{ color: colors.soft }}>{count} saved title{count === 1 ? '' : 's'}</Txt>} />
      ) : (
        <Message
          icon="watchlist"
          title="Your watchlist is empty"
          body="Open any title and tap Watchlist to save it here."
          action={<Button label="Explore titles" onPress={() => router.navigate('/search')} />}
        />
      )}
    </View>
  )
}
