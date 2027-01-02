// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  besidePage,
  coveredFrom,
  isTight,
  keepWidth,
  keptWidth,
  type Laid,
  NOWHERE,
  overBoard,
} from '../src/renderer/shell/beside.ts'

/** Where the four columns stand in a frame as wide as this (`Columns.module.css`). */
function columns(frame: number): Laid {
  const one = (frame - 20 - 18) / 4.42
  const needs = 10 + one * 1.42
  const others = (['works', 'watches', 'done'] as const).map((is, n) => ({ is, left: needs + 6 + n * (one + 6) }))
  return { needs, others }
}

describe('how wide the chat in the panel is', () => {
  it('lies over "Working", "Watching" and "Done" in the window of the owner, and "Needs you" stays in sight', () => {
    for (const frame of [1098, 1230]) {
      const laid = columns(frame)
      const { width, over, covers } = overBoard(frame, laid, null)
      expect(Math.abs(frame - width - (laid.others[0]?.left ?? 0))).toBeLessThanOrEqual(1)
      expect([over, covers]).toEqual([true, false])
      expect(coveredFrom(frame - width, laid)).toEqual(['works', 'watches', 'done'])
    }
  })

  it('takes no more columns of a large window than a chat needs', () => {
    for (const frame of [1000, 1230, 1500, 1800, 2000, 2280, 2560]) {
      const laid = columns(frame)
      const { width } = overBoard(frame, laid, null)
      // It begins where a column begins, and a chat has its full width wherever there is room for that.
      expect(laid.others.some(({ left }) => Math.abs(frame - width - left) <= 1)).toBe(true)
      expect(width).toBeGreaterThanOrEqual(Math.min(760, Math.floor(frame - laid.needs - 6)))
      expect(width).toBeLessThan(1260)
    }
    // The keys still reach each column of which something is left to see.
    const laid = columns(2000)
    expect(coveredFrom(2000 - overBoard(2000, laid, null).width, laid)).toEqual(['watches', 'done'])
    expect(coveredFrom(530, columns(1230))).toEqual(['watches', 'done'])
    expect(coveredFrom(530, null)).toEqual([])
  })

  it('is as wide as the user made it, but never over "Needs you", and never too narrow for a chat', () => {
    const laid = columns(1230)
    expect(overBoard(1230, laid, 600).width).toBe(600)
    // And no line of the column under it looks out.
    expect(overBoard(1230, laid, 5000).width).toBe(Math.ceil(1230 - laid.needs - 6))
    expect(overBoard(1230, laid, 100).width).toBe(400)
  })

  it('has all of a narrow window', () => {
    const narrow: Laid = { needs: 358, others: [{ is: 'works', left: 364 }] }
    expect(overBoard(678, narrow, null)).toMatchObject({ width: 678, covers: true })
    expect(besidePage(678, null)).toMatchObject({ width: 678, covers: true })
    expect(besidePage(819, null)).toMatchObject({ width: 819, covers: true })
    expect(besidePage(820, null)).toMatchObject({ width: 400, covers: false })
  })

  it('shares the frame with any other page, and both keep what a chat needs', () => {
    expect(besidePage(1230, null)).toEqual({ ...NOWHERE, width: 615, most: 810 })
    expect(besidePage(1230, 5000).width).toBe(810)
    expect(besidePage(1230, 100).width).toBe(400)
  })

  it('leaves the tasks beside the chat of Vecdo Bot in sight where both chats have enough', () => {
    expect(1230 - besidePage(1230, null, 684).width).toBe(684)
    // The window of the owner.
    expect(1098 - besidePage(1098, null, 684).width).toBe(684)
    expect(1084 - besidePage(1084, null, 684).width).toBe(684)
    // There they make room, as in any window that is too narrow for them.
    expect(besidePage(1000, null, 684).width).toBe(500)
    expect(besidePage(1600, null, 684).width).toBe(800)
  })

  it('says nothing before the window is measured', () => {
    expect([overBoard(0, null, null), overBoard(0, null, 700, 360), besidePage(0, 700)]).toEqual(Array(3).fill(NOWHERE))
    expect([0, 420, 699, 700].map(isTight)).toEqual([false, true, true, false])
  })

  it('also lies over a Board that shows no columns, like one without tasks', () => {
    expect(overBoard(1230, null, null)).toEqual({ ...NOWHERE, width: 810, most: 810, over: true })
  })
})

describe('how it lies on a Board with Vecdo Bot at its end', () => {
  /** The columns have what the bot leaves, and none is narrower than its words need (`Columns.module.css`). */
  const besideBot = (frame: number, bot: number): Laid => {
    const { needs } = columns(Math.max(frame - bot, 860))
    return { needs, others: [{ is: 'works', left: needs + 6 }] }
  }

  it('stands between "Needs you" and the bot, so that all three are in sight', () => {
    const laid = besideBot(1231, 360)
    const lies = overBoard(1231, laid, null, 360)
    expect(lies).toMatchObject({ ends: 360, over: true, covers: false })
    expect(lies.width).toBe(Math.ceil(1231 - 360 - laid.needs - 6))
    // As wide as the user made it, but never over one of the two.
    expect(overBoard(1231, laid, 5000, 360).width).toBe(lies.width)
    expect(overBoard(1231, laid, 420, 360)).toMatchObject({ width: 420, ends: 360 })
  })

  it('lies over all of the bot where the two have no room beside each other, and over the whole Board where nothing has', () => {
    const laid = besideBot(1000, 360)
    expect(overBoard(1000, laid, null, 360)).toMatchObject({ ends: 0, over: true, covers: false })
    expect(overBoard(560, laid, null, 360)).toMatchObject({ width: 560, ends: 0, covers: true })
  })

  it('never lets a part of the bot look out from under it, nor lies over "Needs you", in any window', () => {
    for (let frame = 300; frame <= 2600; frame += 7)
      for (const bot of [50, 360, 440, 700].filter((one) => one <= frame))
        for (const chosen of [null, 400, 640, 5000]) {
          const laid = besideBot(frame, bot)
          const { width, least, most, ends, covers } = overBoard(frame, laid, chosen, bot)
          const what = `${frame} ${bot} ${chosen}`
          expect(ends === bot || width >= bot, what).toBe(true)
          if (covers) expect([width, ends], what).toEqual([frame, 0])
          else {
            expect(frame - ends - width, what).toBeGreaterThanOrEqual(Math.floor(laid.needs))
            // Its edge can be dragged no further than that either.
            expect([width >= least, width <= most, least >= (ends ? 400 : Math.max(400, bot))], what).toEqual([
              ...[true, true, true],
            ])
          }
        }
  })
})

describe('the width that the user gave it', () => {
  beforeEach(() => localStorage.clear())

  it('is kept for the Board and for the other pages by themselves, until they give it back', () => {
    expect([keptWidth('board'), keptWidth('page')]).toEqual([null, null])
    keepWidth('board', 700.4)
    keepWidth('page', 520)
    expect([keptWidth('board'), keptWidth('page')]).toEqual([700, 520])
    keepWidth('board', null)
    expect([keptWidth('board'), keptWidth('page')]).toEqual([null, 520])
    // Vecdo Bot at the end of the Board has one of its own, and may be narrower than the chat of a task.
    keepWidth('bot', 370)
    expect([keptWidth('board'), keptWidth('page'), keptWidth('bot')]).toEqual([null, 520, 370])
  })

  it('counts only where it is one', () => {
    for (const kept of ['', 'wide', '12', 'NaN', 'Infinity']) {
      localStorage.setItem('vecdo.besideWidth', kept)
      expect(keptWidth('page')).toBeNull()
    }
  })
})
