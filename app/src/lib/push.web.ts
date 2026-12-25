import type { Notice } from './api'

// Push is for phones. The browser preview only has the inbox.
export type PushState = 'on' | 'ask' | 'off' | 'unavailable'
export type Tapped = Pick<Notice, 'kind' | 'data'>
export const registerPush = async (_ask: boolean): Promise<PushState> => 'unavailable'
export const openPhoneSettings = async () => {}
export const forgetPhone = async () => {}
export const listenForPush = (_on: { tap: (n: Tapped) => void; arrive: () => void }) => () => {}
