import { describe, expect, it } from 'vitest'
import {
  back,
  besidePage,
  CLOSED,
  followed,
  isTight,
  type Laid,
  opened,
  overBoard,
  type Trail,
  taskStep,
  without,
} from '../src/renderer/shell/beside.ts'

const names = (trail: Trail) => trail.map(({ workspaceId }) => workspaceId)
const [a, b, c] = ['a', 'b', 'c'].map(taskStep) as [Trail[0], Trail[0], Trail[0]]

describe('what is open in the panel at the right', () => {
  it('shows only what was pressed on the page, and what is there already stays with its way back', () => {
    expect(names(opened(CLOSED, a))).toEqual(['a'])
    expect(names(opened([a], b))).toEqual(['b'])
    const way: Trail = [a, b]
    expect(opened(way, b)).toBe(way)
    // Pressed on the page it is no way back any more: the user looks at that task, and not at where it came from.
    expect(names(opened(way, a))).toEqual(['a'])
  })

  it('goes on from a chat in it and back again, and never in a circle', () => {
    const main = opened(CLOSED, a)
    const part = followed(main, b)
    expect(names(part)).toEqual(['a', 'b'])
    expect(names(followed(part, c))).toEqual(['a', 'b', 'c'])
    expect(names(followed(part, a))).toEqual(['a'])
    expect(names(back(part))).toEqual(['a'])
    expect(back(main)).toEqual([])
  })

  it('lets a task go that is gone, and shows what was open before it', () => {
    const way: Trail = [a, b]
    expect(names(without(way, new Set(['b'])))).toEqual(['a'])
    expect(without([b], new Set(['b']))).toEqual([])
    expect(without(way, new Set(['c']))).toBe(way)
  })
})

/** Where the four columns stand in a frame as wide as this (`Columns.module.css`). */
function columns(frame: number): Laid {
  const one = (frame - 20 - 18) / 4.42
  const needs = 10 + one * 1.42
  return { needs, others: [0, 1, 2].map((n) => needs + 6 + n * (one + 6)) }
}

describe('how wide it is', () => {
  it('lies over "Working", "Watching" and "Done" in the window of the owner, and "Needs you" stays in sight', () => {
    const laid = columns(1230)
    const { width, over, covers } = overBoard(1230, laid, null)
    expect(Math.abs(1230 - width - (laid.others[0] ?? 0))).toBeLessThanOrEqual(1)
    expect([over, covers]).toEqual([true, false])
  })

  it('takes no more columns of a large window than a chat needs', () => {
    for (const frame of [1000, 1230, 1500, 1800, 2000, 2280, 2560]) {
      const laid = columns(frame)
      const { width } = overBoard(frame, laid, null)
      // It begins where a column begins, and a chat has its full width wherever there is room for that.
      expect(laid.others.some((left) => Math.abs(frame - width - left) <= 1)).toBe(true)
      expect(width).toBeGreaterThanOrEqual(Math.min(760, Math.floor(frame - laid.needs - 6)))
      expect(width).toBeLessThan(1260)
    }
  })

  it('is as wide as the user made it, but never over "Needs you", and never too narrow for a chat', () => {
    const laid = columns(1230)
    expect(overBoard(1230, laid, 600).width).toBe(600)
    expect(overBoard(1230, laid, 5000).width).toBe(Math.floor(1230 - laid.needs - 6))
    expect(overBoard(1230, laid, 100).width).toBe(420)
  })

  it('has all of a narrow window', () => {
    expect(overBoard(678, { needs: 358, others: [364] }, null)).toMatchObject({ width: 678, covers: true })
    expect(besidePage(678, null)).toMatchObject({ width: 678, covers: true })
    expect(besidePage(840, null)).toMatchObject({ width: 420, covers: false })
  })

  it('shares the frame with any other page, and both keep what a chat needs', () => {
    expect(besidePage(1230, null)).toEqual({ width: 615, most: 810, over: false, covers: false })
    expect(besidePage(1230, 5000).width).toBe(810)
    expect(besidePage(1230, 100).width).toBe(420)
  })

  it('leaves the tasks beside the chat of Vecdo Bot in sight where both chats have enough', () => {
    expect(1230 - besidePage(1230, null, 684).width).toBe(684)
    expect(1104 - besidePage(1104, null, 684).width).toBe(684)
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
