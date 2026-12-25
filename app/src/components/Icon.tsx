import Svg, { Path } from 'react-native-svg'
import { colors } from '../lib/theme'

/** One hand-drawn set: 24 x 24, one stroke, rounded ends. */
const paths = {
  home: 'M3 10L12 3L21 10V21H15V14H9V21H3Z',
  search: 'M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10M15 15L21 21',
  watchlist: 'M6 3H18V21L12 17L6 21Z',
  profile: 'M16 8A4 4 0 1 1 8 8A4 4 0 1 1 16 8M4 21Q4 14 12 14T20 21',
  bell: 'M3 18H21L19 15V10A7 7 0 0 0 5 10V15ZM10 21H14',
  play: 'M6 3L21 12L6 21Z',
  pause: 'M8 5V19M16 5V19',
  back: 'M15 4L7 12L15 20',
  next: 'M9 4L17 12L9 20',
  plus: 'M4 12H20M12 4V20',
  check: 'M4 12L10 18L21 6',
  lock: 'M5 10H19V21H5ZM8 10V7A4 4 0 0 1 16 7V10',
  exit: 'M10 4H4V20H10M10 12H22M17 7L22 12L17 17',
  film: 'M4 4H20V20H4ZM8 4V20M16 4V20M4 9.3H8M4 14.7H8M16 9.3H20M16 14.7H20',
  upload: 'M12 16V4M7 9L12 4L17 9M4 16V20H20V16',
  up: 'M12 20V5M6 11L12 5L18 11',
  down: 'M12 4V19M6 13L12 19L18 13',
  trash: 'M4 7H20M9 7V4H15V7M6 7L7 21H17L18 7',
  edit: 'M4 20L5 15L16 4L20 8L9 19Z',
  copy: 'M8 8H20V20H8ZM16 8V4H4V16H8',
  clock: 'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M12 7V12L15.5 14',
  refresh: 'M20 12A8 8 0 1 1 17.5 6.2M18 2V7H13',
  close: 'M5 5L19 19M19 5L5 19',
  offline: 'M3 3L21 21M5 12.5Q7.5 10.3 10.5 9.5M14 9.3Q17 10 19 12.5M8.5 16Q12 13.5 15.5 16M12 20V20.1',
  send: 'M21 3L10 14M21 3L14 21L10 14L3 10Z',
  people: 'M13 8A4 4 0 1 1 5 8A4 4 0 1 1 13 8M2 21Q2 14 9 14T16 21M16 4.5A4 4 0 0 1 16 11.5M18.5 14.6Q22 16 22 21',
  shield: 'M12 3L20 6V12Q20 18 12 21Q4 18 4 12V6ZM8.5 12L11 14.5L15.5 9.5',
  link: 'M10 5H5V19H19V14M14 4H20V10M20 4L11 13',
  stack: 'M4 9H20V21H4ZM7 5.5H17M9.5 2.5H14.5',
  star: 'M12 3L14.7 9L21 9.7L16.3 14L17.6 20.5L12 17.2L6.4 20.5L7.7 14L3 9.7L9.3 9Z',
  card: 'M3 6H21V19H3ZM3 10.5H21M7 15H11',
  rupee: 'M7 4H18M7 8.7H18M7 4H10A4.6 4.6 0 0 1 10 13.4H7L15 21',
  settings: 'M4 7H12M18 7H20M4 17H6M12 17H20M18 7A3 3 0 1 1 12 7A3 3 0 1 1 18 7M12 17A3 3 0 1 1 6 17A3 3 0 1 1 12 17',
  flag: 'M5 21V4H19L15.5 8.5L19 13H5',
  block: 'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M5.7 5.7L18.3 18.3',
  video: 'M3 6H15V18H3ZM15 10.5L21 7V17L15 13.5',
}
export type IconName = keyof typeof paths

export const Icon = ({ name, size = 21, color = colors.text, filled }: { name: IconName; size?: number; color?: string; filled?: boolean }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <Path d={paths[name]} stroke={color} strokeWidth={1.9} strokeLinejoin="round" strokeLinecap="round" fill={filled ? color : 'none'} />
  </Svg>
)
