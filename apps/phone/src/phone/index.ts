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
  setDark?(dark: boolean): void
  forgetRights?(): void
  nameOf?(file: string): string | null
  /** Only on the iPhone. */
  closeQuestions?(): Promise<void>
  showCursor?(): Promise<void>
  showFirst?(field: string): Promise<void>
  watchSearch?(): Promise<void>
  addListener(event: 'searchEnds', listener: () => void): { remove(): void }
}

const phone = requireOptionalNativeModule<ThisPhone>('ThisPhone')

/** The language that was chosen for Vecdo alone, in the app or in the settings of the phone. */
export function language(): Language | null {
  const said = phone?.language()
  return isLanguage(said) ? said : null
}
export const setLanguage = (language: Language): void => phone?.setLanguage(language)

/** Says which colours the clock and the buttons of the phone lie on. Each page of an iPhone says that itself. */
export const setDark = (dark: boolean): void => phone?.setDark?.(dark)

/** Keeps the app out of the pictures that the list of open apps shows. */
export const hideInSwitcher = (hides: boolean): void => phone?.hideInSwitcher(hides)

/** Android lets an app read a file that the user took there for good. Vecdo gives that back. */
export const forgetRights = (): void => phone?.forgetRights?.()

/** What a file is called. Of one of another app the address on Android may say only a number. */
export function nameOf(file: string): string {
  const said = phone?.nameOf?.(file)
  if (said) return said
  const name = file.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(name)
  } catch {
    // A "%" that stands for itself, like in "100%.pdf".
    return name
  }
}

const nothing = () => {}
/** On an iPhone the questions of the system stand over all that the app draws, also over what covers it. */
export const closeQuestions = (): void => void phone?.closeQuestions?.().catch(nothing)

/** Moves the page of an iPhone to where the user writes in it. */
export const showCursor = (): void => void phone?.showCursor?.().catch(nothing)

/** Has the field with this `testID` begin with its first words. That of an iPhone does so with its last. */
export const showFirst = (field: string): void => void phone?.showFirst?.(field).catch(nothing)

/** Has an iPhone say when the user closes the search that is open in a bar now. */
export const watchSearch = (): void => void phone?.watchSearch?.().catch(nothing)
export const onSearchEnds = (listener: () => void): (() => void) => {
  const heard = phone?.watchSearch && phone.addListener('searchEnds', listener)
  return () => heard?.remove()
}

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
