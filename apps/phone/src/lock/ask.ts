import {
  AuthenticationType,
  authenticateAsync,
  getEnrolledLevelAsync,
  SecurityLevel,
  supportedAuthenticationTypesAsync,
} from 'expo-local-authentication'
import type { Words } from '@/words/en'
import type { Since } from './when'

const IOS = process.env.EXPO_OS === 'ios'

/** The last time that the user showed that it is them, and that the app went out of sight. */
export const since: Since = { opened: null, left: null }

export type How = 'face' | 'touch' | 'finger' | 'code'

/** How this phone finds out who holds it. `null`: it cannot, because it has no passcode either. */
export async function howItAsks(): Promise<How | null> {
  const level = await getEnrolledLevelAsync()
  if (level === SecurityLevel.NONE) return null
  if (level === SecurityLevel.SECRET) return 'code'
  const kinds = await supportedAuthenticationTypesAsync()
  if (IOS) return kinds.includes(AuthenticationType.FACIAL_RECOGNITION) ? 'face' : 'touch'
  // Android does not say which of them the user set up, and "face" there is often one that a photo opens.
  return 'finger'
}

/** Asks the system who holds the phone. The app never sees a face, a finger or a code. */
export async function isTheUser(t: Words): Promise<boolean> {
  const { success } = await authenticateAsync({ promptMessage: t.lock.why, cancelLabel: t.cancel })
  if (success) Object.assign(since, { opened: Date.now(), left: null })
  return success
}
