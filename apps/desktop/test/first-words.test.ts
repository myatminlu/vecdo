// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { keepFirstWords, useFirstWords, wordsFor } from '../src/renderer/new-conversation/first-words.ts'
import { closeAll, fillSetup, open } from './setup-window.ts'

// The examples under the first message, which who never worked with an agent sends as they are.

beforeAll(() => fillSetup('darwin'))
afterEach(closeAll)

let words = {} as ReturnType<typeof useFirstWords>
/** The message box, as far as it knows of them. */
function Box() {
  words = useFirstWords()
  return null
}

test('an example changes nothing in a folder that has something in it', () => {
  for (const git of [true, false])
    for (const { text } of wordsFor({ empty: false, git })) expect(text).toMatch(/Change nothing( yet)?\.$/)
  expect(wordsFor({ empty: false, git: false })[0]?.name).toBe('Explain this folder')
  expect(wordsFor({ empty: true, git: true })[0]?.name).toBe('Make a web page')
})

test('they are there from the setup to the first message, also after the app was closed, and never again', async () => {
  const box = () => open(() => createElement(Box))
  ;(await box()).close()
  expect(words.first).toBeNull()
  keepFirstWords('one')
  ;(await box()).close()
  await box()
  expect(words.first).toEqual({ empty: 'one' })
  await act(async () => words.over())
  expect(words.first).toBeNull()
  await box()
  expect(words.first).toBeNull()
})
