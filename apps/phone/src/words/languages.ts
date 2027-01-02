/** The languages of the app, each called as its own people call it. */
export const LANGUAGES = { en: 'English', my: 'မြန်မာ' } as const
export type Language = keyof typeof LANGUAGES

/** English until the user chose another one, whatever the language of the phone is, as the owner decided on 2026-12-31. */
export const DEFAULT_LANGUAGE: Language = 'en'
export const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && Object.hasOwn(LANGUAGES, value)
