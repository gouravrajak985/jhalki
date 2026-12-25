import { router } from 'expo-router'
import { AdminList } from '../../components/AdminList'
import { Avatar } from '../../components/Avatar'
import { Row, Txt } from '../../components/ui'
import { roleNames, type Person } from '../../lib/admin'
import { colors } from '../../lib/theme'

export default function People() {
  return (
    <AdminList<Person>
      what="users"
      placeholder="Name or email"
      filterName="role"
      filters={[{ label: 'All', value: null }, { label: 'Viewers', value: 'user' }, { label: 'Publishers', value: 'publisher' }, { label: 'Admins', value: 'admin' }]}
      row={(p) => (
        <Row
          label={`${p.name}, ${p.bannedAt ? 'banned' : roleNames[p.role]}`}
          onPress={() => router.push({ pathname: '/admin/person/[id]', params: { id: p.id } })}
          left={<Avatar user={p} size={42} />}
          title={p.name}
          lines={[p.email]}
          right={
            <Txt size="small" style={{ fontWeight: '600', color: p.bannedAt ? colors.danger : p.role === 'user' ? colors.muted : colors.lilac }}>
              {p.bannedAt ? 'Banned' : roleNames[p.role]}
            </Txt>
          }
        />
      )}
    />
  )
}
