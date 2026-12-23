import type { MenuItemConstructorOptions } from 'electron'
import { expect, test } from 'vitest'
import { type Clicked, englishOf, writingMenu } from '../src/main/writing-menu.ts'

// The menu of the right button where the user writes: the words that a wrong one may have meant, which only the user picks.

const clicked = (more: Partial<Clicked>): Clicked => ({
  ...{ isEditable: true, misspelledWord: '', dictionarySuggestions: [] },
  editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true },
  ...more,
})

function menu(more: Partial<Clicked>) {
  const did: string[] = []
  const items = writingMenu(clicked(more), {
    replace: (word) => did.push(`replace ${word}`),
    learn: (word) => did.push(`learn ${word}`),
  })
  const names = items.map(({ label, role, type }) => label ?? role ?? type)
  const click = (name: string) => {
    const item = items.find(({ label }) => label === name)
    ;(item?.click as (() => void) | undefined)?.()
  }
  return { items, names, did, click }
}

const EDIT = ['cut', 'copy', 'paste', 'separator', 'selectAll']

test('a wrong word offers what it may have meant, and changes only with a click', () => {
  const { names, did, click } = menu({ misspelledWord: 'buton', dictionarySuggestions: ['Burton', 'button', 'futon'] })
  expect(names).toEqual(['Burton', 'button', 'futon', 'separator', 'Add to Dictionary', 'separator', ...EDIT])
  expect(did).toEqual([])
  click('button')
  click('Add to Dictionary')
  expect(did).toEqual(['replace button', 'learn buton'])
})

test('the menu stays short, and says when there is no other word', () => {
  const many = menu({ misspelledWord: 'x', dictionarySuggestions: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] })
  expect(many.names.slice(0, 7)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'separator'])
  const none = menu({ misspelledWord: 'Vecdoo' })
  expect(none.items[0]).toEqual({ label: 'No suggestions', enabled: false })
})

test('a right word has only the menu of writing, and what is not written in has none', () => {
  const { items, names } = menu({
    editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: true },
  })
  expect(names).toEqual(EDIT)
  const enabled = (role: MenuItemConstructorOptions['role']) => items.find((item) => item.role === role)?.enabled
  expect([enabled('cut'), enabled('copy'), enabled('paste')]).toEqual([false, false, true])
  expect(menu({ isEditable: false, misspelledWord: 'buton', dictionarySuggestions: ['button'] }).names).toEqual([])
})

test('words are checked by the English of the computer, where macOS has it, else by the American one', () => {
  expect(englishOf(['en-GB'])).toBe('en_GB')
  expect(englishOf(['my-MM', 'en-AU', 'en-US'])).toBe('en_AU')
  for (const languages of [['en-US'], ['en-MM'], ['en'], ['my-MM'], ['eng-GB'], []])
    expect(englishOf(languages)).toBe('en')
})
