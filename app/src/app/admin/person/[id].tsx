import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Linking, View } from 'react-native'
import { Avatar } from '../../../components/Avatar'
import { ReasonForm } from '../../../components/Decide'
import { Reports } from '../../../components/Reports'
import { Button, Choice, ErrorText, FormPage, Glass, LinkRow, LoadError, Loading, Note, Row, Tag, Txt } from '../../../components/ui'
import { roleNames, useAdminAction, usePerson } from '../../../lib/admin'
import type { Role } from '../../../lib/api'
import { confirm } from '../../../lib/confirm'
import { useFresh } from '../../../lib/fresh'
import { longDate } from '../../../lib/money'
import { colors, space } from '../../../lib/theme'

const REASONS = ['Uploading copied videos.', 'Abusive behaviour.', 'Fake or misleading account.']
const roles = Object.keys(roleNames) as Role[]
const effects: Record<Role, string> = {
  user: 'They will only be able to watch.',
  publisher: 'They will be able to upload titles for review.',
  admin: 'They will be able to approve titles and manage everyone else.',
}

export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const page = useFresh(usePerson(id))
  const act = useAdminAction()
  const [banning, setBanning] = useState(false)
  if (page.isPending) return <Loading />
  if (!page.data) return <LoadError error={page.error} retry={page.refetch} />
  const p = page.data.user

  async function setRole(name: string) {
    const role = roles.find((r) => roleNames[r] === name)!
    if (role === p.role || act.isPending) return
    if (await confirm(`Make ${p.name} ${role === 'admin' ? 'an admin' : `a ${roleNames[role].toLowerCase()}`}?`, effects[role], 'Change role')) {
      act.mutate({ path: `/admin/users/${p.id}/role`, body: { role } })
    }
  }
  return (
    <FormPage>
      <Glass style={{ alignItems: 'center', paddingVertical: 32, paddingHorizontal: space.md, gap: 6 }}>
        <Avatar user={p} size={76} />
        <Txt size="heading" numberOfLines={1} style={{ marginTop: space.sm }}>{p.name}</Txt>
        <Txt numberOfLines={1} style={{ color: colors.soft }}>{p.email}</Txt>
        <Tag color={p.bannedAt ? colors.danger : colors.text}>{p.bannedAt ? 'Banned' : roleNames[p.role]}</Tag>
      </Glass>
      <Reports reports={page.data.reports} busy={act.isPending} onDismiss={(ids) => act.mutate({ path: '/admin/reports/dismiss', body: { ids } })} />
      {p.bannedAt && <Note color={colors.danger} title="Banned">{p.banReason ?? ''}</Note>}
      <View>
        <Row title="Joined" right={<Txt>{new Date(p.createdAt).toLocaleDateString()}</Txt>} />
        {p.paidUntil && <Row title="Plan paid until" right={<Txt>{longDate(p.paidUntil)}</Txt>} />}
        {p.role !== 'user' && <Row title="Live titles" right={<Txt>{p.liveTitles}</Txt>} />}
        {p.pageUrl && <LinkRow icon="link" title="Verified page" onPress={() => Linking.openURL(p.pageUrl!).catch(() => {})} />}
      </View>
      {p.locked ? (
        <Txt muted>This is your own account or an owner account, so it cannot be changed here.</Txt>
      ) : (
        <>
          {!p.bannedAt && <Choice label="Role" options={roles.map((r) => roleNames[r])} value={roleNames[p.role]} onChange={setRole} />}
          {banning ? (
            <ReasonForm
              title={`Why ban ${p.name}?`}
              presets={REASONS}
              confirmLabel="Ban account"
              busy={act.isPending}
              error={act.error?.message}
              onCancel={() => setBanning(false)}
              onConfirm={(reason) => act.mutate({ path: `/admin/users/${p.id}/ban`, body: { reason } }, { onSuccess: () => setBanning(false) })}
            />
          ) : (
            <View style={{ gap: 10 }}>
              <ErrorText>{act.error?.message}</ErrorText>
              {p.bannedAt ? (
                <Button label="Lift the ban" icon="refresh" busy={act.isPending} onPress={() => act.mutate({ path: `/admin/users/${p.id}/unban` })} />
              ) : p.role === 'admin' ? (
                <Txt size="small" muted>Change the role first to be able to ban this account.</Txt>
              ) : (
                <>
                  <Button label="Ban account" kind="danger" disabled={act.isPending} onPress={() => setBanning(true)} />
                  <Txt size="small" muted>They are signed out at once{p.liveTitles ? ', and viewers can no longer see their titles' : ''}.</Txt>
                </>
              )}
            </View>
          )}
        </>
      )}
    </FormPage>
  )
}
