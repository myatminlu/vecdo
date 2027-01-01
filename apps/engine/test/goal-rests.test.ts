import { expect, test } from 'vitest'
import { world } from './goal-stands-setup.ts'
import { FINISHED, HOUR } from './states-setup.ts'

test('work that the user let rest is paused at its goal and calls nobody, and what they ended is over there', () => {
  const { store, did, pull, write, line, steps, stepsAre, opens, pass, told, news, id, clock } = world()
  const page = did('The page', FINISHED)
  pull(page.workspaceId, 12, 'red')
  write('# Shop', `- [ ] The page (${id(page)})`)
  const task = { kind: 'task', workspaceId: page.workspaceId }
  expect(line()).toEqual(['Needs a look: “The page” · finished, but the checks of its pull request #12 failed'])

  const kept = { is: 'stands' as const, at: clock.now, left: [], followUps: [] }
  store.setEnough(page.chatId, { ...kept, how: 'pause' })
  expect(line()).toEqual(['Paused: “The page” · you paused it, until you go on with it'])
  expect([steps(), stepsAre(), opens()]).toEqual([['You paused it, until you go on with it'], ['waits'], task])
  pass(3 * HOUR)
  expect([told(), news()]).toEqual([[], null])

  // Something happened for which it would have to go on, so they are asked whether it does.
  store.setEnough(page.chatId, { ...kept, how: 'stop', asks: { at: clock.now, why: 'Checks failed on #12' } })
  expect(line()).toEqual(['Needs you: “The page” · say whether it goes on: checks failed on #12'])
  // Their task asks them itself, so its goal calls them no second time.
  expect([opens(), told()]).toEqual([task, []])

  store.setEnough(page.chatId, kept)
  expect(stepsAre()).toEqual(['untested'])
  expect(told()).toEqual(['done: Its only step is over. You ended it yourself.'])
})
