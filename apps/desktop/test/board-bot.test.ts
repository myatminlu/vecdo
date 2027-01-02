// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import type { Laid } from '../src/renderer/shell/beside.ts'
import { boardBot, FOLDED_ENDS, isNarrow, keepOpen, keptOpen } from '../src/renderer/shell/board-bot.ts'

/** Two columns beside each other, as in a narrow window. */
const two = (frame: number): Laid => ({ needs: frame / 2, others: [{ is: 'works', left: frame / 2 + 6 }] })

describe('how Vecdo Bot stands at the end of the Board', () => {
  it('has a column of its own in the window of the owner, and the others keep the most of it', () => {
    expect(boardBot(1231, true, null, null)).toEqual({
      ...{ is: 'beside', width: 360, ends: 360, most: 1231 - 412, covers: false },
    })
    // Without the sidebar, and on a large screen, it has more, but never more than its chat needs.
    expect([1503, 1900, 2600].map((frame) => boardBot(frame, true, null, null).width)).toEqual([436, 440, 440])
  })

  it('is as wide as the user made it, but two columns always stay beside it', () => {
    expect(boardBot(1231, true, null, 520).width).toBe(520)
    expect(boardBot(1231, true, null, 5000).width).toBe(1231 - 412)
    expect(boardBot(1231, true, null, 100).width).toBe(360)
    for (let frame = 941; frame < 2600; frame += 13)
      expect(frame - boardBot(frame, true, null, 5000).width).toBeGreaterThanOrEqual(412)
  })

  it('folds to its name, which has the room of a folded column', () => {
    expect(boardBot(1231, false, null, null)).toMatchObject({ is: 'folded', ends: FOLDED_ENDS, covers: false })
    expect(boardBot(700, false, null, null)).toMatchObject({ is: 'folded', ends: FOLDED_ENDS, covers: false })
  })

  it('lies over the columns after "Needs you" in a narrow window, which it never squeezes', () => {
    expect([isNarrow(940), isNarrow(941)]).toEqual([true, false])
    expect(boardBot(940, true, two(940), null)).toEqual({ is: 'over', width: 464, most: 464, ends: 464, covers: false })
    // Where that is too little for a chat, and before anybody knows where the columns are, it has all of it.
    expect(boardBot(700, true, two(700), null)).toMatchObject({ is: 'over', width: 700, covers: true })
    expect(boardBot(900, true, null, null)).toMatchObject({ is: 'over', width: 900, covers: true })
  })
})

describe('whether it is open', () => {
  beforeEach(() => localStorage.clear())

  it('is kept as the user left it, and it is open at first', () => {
    expect(keptOpen()).toBe(true)
    keepOpen(false)
    expect(keptOpen()).toBe(false)
    keepOpen(true)
    expect(keptOpen()).toBe(true)
  })
})
