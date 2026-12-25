import { View } from 'react-native'
import { longDate, monthName, rupees, watchTime, type MonthEarned } from '../lib/money'
import { colors } from '../lib/theme'
import { Row, Txt } from './ui'

/** Finished months: what was earned, and whether it was sent. */
export const Months = ({ months }: { months: MonthEarned[] }) => (
  <View>
    {months.map((m) => (
      <Row
        key={m.month}
        title={monthName(m.month)}
        lines={[`${watchTime(m.paidMs)} watched on a plan`, m.paidAt && `Sent ${longDate(m.paidAt)}, reference ${m.reference}`]}
        right={
          <View style={{ alignItems: 'flex-end' }}>
            <Txt style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>{rupees(m.amount)}</Txt>
            <Txt size="small" style={{ color: m.paidAt ? colors.green : colors.amber }}>{m.paidAt ? 'Paid' : 'To be paid'}</Txt>
          </View>
        }
      />
    ))}
  </View>
)
