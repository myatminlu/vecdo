import { expect, test } from 'vitest'
import { taskIdOf, taskLink, taskParts, withoutTaskLinks } from '../src/index.ts'

// A task is named where the user reads it by a link of Markdown to its id, and by its name alone everywhere else.

test('only the id of a task makes a link to one, or as much of its beginning as the bot writes', () => {
  expect(taskIdOf('vecdo:task/240e1a2b')).toBe('240e1a2b')
  expect(taskIdOf('VECDO:Task/240E1A2B-0c11-4d3a-9a51-2f6f0a7c1e22')).toBe('240e1a2b-0c11-4d3a-9a51-2f6f0a7c1e22')
  for (const other of [
    ...[
      'vecdo:task/',
      'vecdo:task/240e1a2',
      'vecdo:task/../settings',
      'vecdo:task/240e1a2b/allow',
      'vecdo:task/240e1a2b?x',
    ],
    ...['vecdo:settings/240e1a2b', 'vecdo://task/240e1a2b', 'https://example.com/vecdo:task/240e1a2b', '240e1a2b'],
    `vecdo:task/${'a'.repeat(65)}`,
  ])
    expect(taskIdOf(other), other).toBeNull()
})

test('a text is its words and the names of its tasks, and every letter between them stays as it is', () => {
  const text = `${taskLink('Prices', '240e1a2b')} waits for ${taskLink('ပုံတွေ ပြင်', '5e8d47ae')}.`
  expect(taskParts(text)).toEqual([
    { text: 'Prices', task: '240e1a2b' },
    { text: ' waits for ' },
    { text: 'ပုံတွေ ပြင်', task: '5e8d47ae' },
    { text: '.' },
  ])
  expect(withoutTaskLinks(text)).toBe('Prices waits for ပုံတွေ ပြင်.')
  // What is no id of a task leaves the words all the same, so that nobody reads where it does not lead.
  expect(taskParts('[Prices](vecdo:task/no)')).toEqual([{ text: 'Prices' }])
  for (const other of ['a [link](https://example.com) and `handlers[i](event)`', '[x] done\n- [ ] open', ''])
    expect([
      withoutTaskLinks(other),
      taskParts(other)
        .map((part) => part.text)
        .join(''),
    ]).toEqual([other, other])
})
