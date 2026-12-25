import { Platform, useWindowDimensions } from 'react-native'

export const colors = {
  bg: '#08080B',
  /** Header bars. */
  slate: '#1C2637',
  nav: '#111118',
  field: '#202027',
  line: 'rgba(255,255,255,0.1)',
  text: '#FFFFFF',
  soft: '#E0E0E6',
  muted: '#B9B9C6',
  /** Filled buttons and selected chips. */
  violet: '#5649F2',
  /** Violet for text and icons on black. */
  lilac: '#A49AFF',
  green: '#5FD39A',
  amber: '#F3BD5B',
  danger: '#FF8178',
}
export const space = { xs: 4, sm: 8, md: 18, lg: 26, xl: 44 }
/** Poster lettering. Used in capitals. */
export const DISPLAY = 'Anton_400Regular'

/** The browser preview is held to phone width. */
export const MAX_WEB_WIDTH = 480
export function useAppWidth() {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' ? Math.min(width, MAX_WEB_WIDTH) : width
}
