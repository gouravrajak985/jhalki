import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import type { User } from '../lib/api'
import { Txt } from './ui'

export function Avatar({ user, size = 84 }: { user: Pick<User, 'name' | 'photoUrl'>; size?: number }) {
  const shape = { width: size, height: size, borderRadius: size / 2 }
  if (user.photoUrl) return <Image source={user.photoUrl} style={shape} />
  return (
    <LinearGradient
      colors={['#F3EBFF', '#5948EB', '#689EFF']}
      start={{ x: 0, y: 0.2 }}
      end={{ x: 1, y: 0.8 }}
      style={[shape, { alignItems: 'center', justifyContent: 'center', borderWidth: size > 60 ? 2 : 0, borderColor: 'rgba(255,255,255,0.38)' }]}
    >
      <Txt style={{ fontSize: size * 0.42, lineHeight: size * 0.56, fontWeight: '800' }}>{user.name.charAt(0).toUpperCase()}</Txt>
    </LinearGradient>
  )
}
