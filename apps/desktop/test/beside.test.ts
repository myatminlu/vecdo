// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  besidePage,
  coveredBy,
  isTight,
  keepWidth,
  keptWidth,
  type Laid,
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
      expect(coveredBy(width, frame, laid)).toEqual(['works', 'watches', 'done'])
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
    expect(coveredBy(overBoard(2000, laid, null).width, 2000, laid)).toEqual(['watches', 'done'])
    expect(coveredBy(700, 1230, columns(1230))).toEqual(['watches', 'done'])
    expect(coveredBy(700, 1230, null)).toEqual([])
  })

  it('is as wide as the user made it, but never over "Needs you", and never too narrow for a chat', () => {
    const laid = columns(1230)
    expect(overBoard(1230, laid, 600).width).toBe(600)
    expect(overBoard(1230, laid, 5000).width).toBe(Math.floor(1230 - laid.needs - 6))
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
    expect(besidePage(1230, null)).toEqual({ width: 615, most: 810, over: false, covers: false })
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
    expect(overBoard(0, null, null)).toEqual({ width: 0, most: 0, over: false, covers: false })
    expect(besidePage(0, 700)).toEqual({ width: 0, most: 0, over: false, covers: false })
    expect([0, 420, 699, 700].map(isTight)).toEqual([false, true, true, false])
  })

  it('also lies over a Board that shows no columns, like one without tasks', () => {
    expect(overBoard(1230, null, null)).toEqual({ width: 810, most: 810, over: true, covers: false })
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
  })

  it('counts only where it is one', () => {
    for (const kept of ['', 'wide', '12', 'NaN', 'Infinity']) {
      localStorage.setItem('vecdo.besideWidth', kept)
      expect(keptWidth('page')).toBeNull()
    }
  })
})
