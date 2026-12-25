import { Tabs } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, type IconName } from '../../components/Icon'
import { colors } from '../../lib/theme'

const tabs: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Home', icon: 'home' },
  { name: 'search', title: 'Search', icon: 'search' },
  { name: 'watchlist', title: 'Watchlist', icon: 'watchlist' },
  { name: 'profile', title: 'Profile', icon: 'profile' },
]

export default function TabLayout() {
  const insets = useSafeAreaInsets()
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarStyle: { height: 66 + insets.bottom, paddingTop: 7, backgroundColor: colors.nav, borderTopColor: 'rgba(255,255,255,0.09)' },
        tabBarLabelStyle: { fontSize: 12.5, fontWeight: '600', marginTop: 2 },
        // Under the icon on every width.
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: colors.lilac,
        tabBarInactiveTintColor: '#AAAAB7',
      }}
    >
      {tabs.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{ title: tab.title, tabBarIcon: ({ focused }) => <Icon name={tab.icon} size={22} color={focused ? colors.lilac : '#AAAAB7'} /> }}
        />
      ))}
    </Tabs>
  )
}
