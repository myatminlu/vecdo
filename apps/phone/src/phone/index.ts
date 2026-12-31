import { requireOptionalNativeModule } from 'expo'
import { isLanguage, type Language } from '@/words/languages'

// What only the system of the phone can do (`modules/this-phone`). In an app that was built without it, like Expo Go,
// the language and the pictures of the switcher stay as they are, and nothing can be sealed.

interface ThisPhone {
  language(): string | null
  setLanguage(language: string): void
  /** Each of these reads and writes a file, and puts a new one in the place of an old one only once it is whole. */
  sealText(text: string, to: string): Promise<void>
  unsealText(from: string): Promise<string>
  sealFile(from: string, to: string): Promise<void>
  unsealFile(from: string, to: string): Promise<void>
  hideInSwitcher(hides: boolean): void
  /** Only on Android. */
  forgetRights?(): void
}

const phone = requireOptionalNativeModule<ThisPhone>('ThisPhone')

/** The language that was chosen for Vecdo alone, in the app or in the settings of the phone. */
export function language(): Language | null {
  const said = phone?.language()
  return isLanguage(said) ? said : null
}
export const setLanguage = (language: Language): void => phone?.setLanguage(language)

/** Keeps the app out of the pictures that the list of open apps shows. */
export const hideInSwitcher = (hides: boolean): void => phone?.hideInSwitcher(hides)

/** Android lets an app read a file that the user took there for good. Vecdo gives that back. */
export const forgetRights = (): void => phone?.forgetRights?.()

function needed(): ThisPhone {
  if (!phone) throw new Error('This app was built without the key of the phone')
  return phone
}

// What waits on this phone is closed with a key that never leaves it. Without it nothing is written: nobody would find
// out that their words lie there open.
export const sealText = async (text: string, to: string): Promise<void> => needed().sealText(text, to)
export const unsealText = async (from: string): Promise<string> => needed().unsealText(from)
export const sealFile = async (from: string, to: string): Promise<void> => needed().sealFile(from, to)
export const unsealFile = async (from: string, to: string): Promise<void> => needed().unsealFile(from, to)
