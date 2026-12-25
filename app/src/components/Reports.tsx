import { View } from 'react-native'
import type { OpenReport } from '../lib/admin'
import { reasonNames } from '../lib/safety'
import { colors, space } from '../lib/theme'
import { ago } from '../lib/time'
import { Button, Note, Txt } from './ui'

/** What people reported about the title or person on this page. Taking it down answers them all. */
export function Reports(props: { reports: OpenReport[]; busy: boolean; onDismiss: (ids: string[]) => void; onWatch?: (episodeId: string) => void }) {
  const { reports } = props
  if (!reports.length) return null
  const urgent = reports.some((r) => r.reason === 'child_safety')
  return (
    <Note color={urgent ? colors.danger : colors.amber} title={reports.length === 1 ? 'Reported once' : `Reported ${reports.length} times`}>
      <View style={{ gap: 14, paddingTop: space.xs }}>
        {reports.map((r) => (
          <View key={r.id} style={{ gap: 2 }}>
            <Txt style={{ fontWeight: '600', color: r.reason === 'child_safety' ? colors.danger : colors.text }}>{reasonNames[r.reason]}</Txt>
            {r.note !== '' && <Txt style={{ color: colors.soft }}>{r.note}</Txt>}
            <Txt size="small" muted>{ago(r.createdAt)}</Txt>
            {r.episode && props.onWatch && (
              <Button small label={`Watch S${r.episode.season} E${r.episode.number}`} icon="play" kind="secondary" style={{ alignSelf: 'flex-start', marginTop: 6 }} onPress={() => props.onWatch!(r.episode!.id)} />
            )}
          </View>
        ))}
        <Button label="Nothing is wrong, close" icon="check" kind="secondary" busy={props.busy} onPress={() => props.onDismiss(reports.map((r) => r.id))} />
      </View>
    </Note>
  )
}
