import type { MenuItemConstructorOptions } from 'electron'

// The menu of the right button over a box in which the user writes, and the English that its words are checked by
// (spelling.ts).

/** As many as fit without looking for the right one. */
const SUGGESTIONS = 6

/** What of a click with the right button the menu goes by. */
export interface Clicked {
  isEditable: boolean
  misspelledWord: string
  dictionarySuggestions: string[]
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
}

/** The menu over a box in which the user writes. Empty anywhere else, where the window has its own menus. */
export function writingMenu(
  { isEditable, misspelledWord, dictionarySuggestions, editFlags }: Clicked,
  { replace, learn }: { replace(word: string): void; learn(word: string): void },
): MenuItemConstructorOptions[] {
  if (!isEditable) return []
  const words: MenuItemConstructorOptions[] =
    misspelledWord === ''
      ? []
      : [
          ...(dictionarySuggestions.length > 0
            ? dictionarySuggestions.slice(0, SUGGESTIONS).map((word) => ({ label: word, click: () => replace(word) }))
            : [{ label: 'No suggestions', enabled: false }]),
          { type: 'separator' },
          { label: 'Add to Dictionary', click: () => learn(misspelledWord) },
          { type: 'separator' },
        ]
  return [
    ...words,
    { role: 'cut', enabled: editFlags.canCut },
    { role: 'copy', enabled: editFlags.canCopy },
    { role: 'paste', enabled: editFlags.canPaste },
    { type: 'separator' },
    { role: 'selectAll', enabled: editFlags.canSelectAll },
  ]
}

/** Where macOS has a dictionary of its own for the English of a country. */
const COUNTRIES = ['GB', 'AU', 'CA', 'IN', 'NZ', 'PH', 'SG', 'ZA']

/** The English that the user reads their computer in, where macOS has a dictionary for it, else the American one. */
export function englishOf(languages: string[]): string {
  const country = languages.find((language) => /^en\b/.test(language))?.split('-')[1]
  return country && COUNTRIES.includes(country) ? `en_${country}` : 'en'
}
