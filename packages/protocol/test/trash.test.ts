import { expect, test } from 'vitest'
import { PERMISSION, trashChosen, trashOnly } from '../src/index.ts'

// A move to the Trash lets go all of its items, only those the user kept ticked, or none.

const items = [
  { path: '/Users/me/Library/Developer/Xcode/DerivedData', bytes: 18_200_000_000 },
  { path: '/Users/me/Downloads/old.dmg', bytes: null },
]

test('an answer to a move to the Trash names what goes', () => {
  expect(trashChosen(PERMISSION.once, items)).toEqual(items.map(({ path }) => path))
  expect(trashChosen(trashOnly(['/Users/me/Downloads/old.dmg']), items)).toEqual(['/Users/me/Downloads/old.dmg'])
  // Only what was asked can go, whatever an answer names.
  expect(trashChosen(trashOnly(['/Users/me/Documents']), items)).toBeNull()
  expect(trashChosen(PERMISSION.no, items)).toBeNull()
  expect(trashChosen('Keep the dmg, it is the only installer I have', items)).toBeNull()
})
