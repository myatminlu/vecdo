import { expect, test } from 'vitest'
import {
  besidePlacementOf,
  GAP,
  MARGIN,
  MENU_INSET,
  placementOf,
  RISE,
  sidePlacementOf,
} from '../src/renderer/parts/placing.ts'

const view = { width: 1200, height: 800 }

test('a popup opens below its button when it fits, else above it, never out of the window', () => {
  const button = { top: 100, bottom: 124, left: 40, right: 64 }
  expect(placementOf(button, { width: 300, height: 200 }, view)).toEqual({
    above: false,
    top: 124 + GAP,
    left: 40,
    maxHeight: 800 - 124 - GAP - MARGIN,
  })
  const low = { top: 700, bottom: 724, left: 1150, right: 1174 }
  expect(placementOf(low, { width: 300, height: 200 }, view, 'right')).toEqual({
    above: true,
    bottom: 800 - 700 + GAP,
    left: 1174 - 300,
    maxHeight: 700 - GAP - MARGIN,
  })
})

test('a menu beside another opens right of it with its first row level with the row that opened it', () => {
  const row = { top: 140, bottom: 172, left: 109, right: 339 }
  const menu = { top: 100, bottom: 300, left: 100, right: 348 }
  expect(sidePlacementOf(menu, row, { width: 200, height: 120 }, view)).toEqual({
    top: 140 - MENU_INSET,
    left: 348 + GAP,
  })
  // At the right of the window it opens left of it.
  const right = { top: 100, bottom: 300, left: 900, right: 1148 }
  expect(sidePlacementOf(right, row, { width: 200, height: 120 }, view)).toEqual({
    top: 140 - MENU_INSET,
    left: 900 - GAP - 200,
  })
  // For rows at the bottom of a menu, like Account of the models, its last row is level with the row.
  expect(sidePlacementOf(menu, row, { width: 200, height: 120 }, view, 'last')).toEqual({
    top: 172 + MENU_INSET - 120,
    left: 348 + GAP,
  })
  // It never leaves the window.
  const deep = { top: 740, bottom: 772, left: 109, right: 339 }
  expect(sidePlacementOf(menu, deep, { width: 200, height: 300 }, view).top).toBe(800 - MARGIN - 300)
})

test('a card beside its line opens left of it, a little above it, and under it only without room there', () => {
  // The line of the Changes in a panel at the right of the window, with the files under it.
  const line = { top: 120, bottom: 160, left: 880, right: 1184 }
  const size = { width: 320, height: 300 }
  const beside = besidePlacementOf(line, size, view)
  expect(beside).toEqual({
    above: false,
    beside: true,
    // A little above the line, for a pointer that drifts up on its way onto it.
    top: 120 - RISE,
    left: 880 - GAP - 320,
    maxHeight: 800 - 2 * MARGIN,
  })
  // At the top of the window it stays in it.
  expect(besidePlacementOf({ ...line, top: MARGIN + 2, bottom: 60 }, size, view)?.top).toBe(MARGIN)
  // All of it is left of the line: nothing under the line is covered, however tall it is.
  expect((beside?.left ?? 0) + size.width).toBeLessThanOrEqual(line.left - GAP)
  // Low in the window it moves up as far as it must, never out of the window.
  const low = { top: 700, bottom: 740, left: 880, right: 1184 }
  expect(besidePlacementOf(low, size, view)?.top).toBe(800 - MARGIN - 300)
  expect(besidePlacementOf(low, { width: 320, height: 2000 }, view)).toMatchObject({ top: MARGIN, maxHeight: 768 })
  // It fits exactly: its left edge at the margin of the window.
  const tight = { top: 120, bottom: 160, left: MARGIN + 320 + GAP, right: 1184 }
  expect(besidePlacementOf(tight, size, view)?.left).toBe(MARGIN)
  // No room left of the line, like in a panel as wide as the window: no place beside it.
  expect(besidePlacementOf({ ...tight, left: tight.left - 1 }, size, view)).toBeNull()
  expect(besidePlacementOf({ top: 120, bottom: 160, left: 16, right: 1184 }, size, view)).toBeNull()
  // Left of what the line is in, like its panel, whose edge is 13 before the line: clear of all of it, as high as before.
  const panel = 880 - 13
  expect(besidePlacementOf(line, size, view, panel)).toMatchObject({ top: 120 - RISE, left: panel - GAP - 320 })
  expect(besidePlacementOf(line, size, view, MARGIN + 320 + GAP)?.left).toBe(MARGIN)
  expect(besidePlacementOf(line, size, view, MARGIN + 320 + GAP - 1)).toBeNull()
  // Only over what it may lie over, like the chat right of a sidebar that ends at 260: never over the sidebar.
  expect(besidePlacementOf(line, size, view, panel, 260)?.left).toBe(panel - GAP - 320)
  expect(besidePlacementOf(line, size, view, 260 + 320 + GAP, 260)?.left).toBe(260)
  expect(besidePlacementOf(line, size, view, 260 + 320 + GAP - 1, 260)).toBeNull()
  // Without a sidebar the margin of the window still counts.
  expect(besidePlacementOf(line, size, view, MARGIN + 320 + GAP - 1, 0)).toBeNull()
})

test('a card beside a line in the last pixels of the window still reaches down to it', () => {
  const size = { width: 320, height: 300 }
  // The line ends at the margin of the window: the card ends there too.
  const edge = { top: 744, bottom: 784, left: 880, right: 1184 }
  expect(besidePlacementOf(edge, size, view)?.top).toBe(784 - 300)
  // The line ends in the margin, 8 before the end of the window: the card ends with it, so that the pointer that goes
  // left from any of the line comes onto it.
  const lower = { top: 752, bottom: 792, left: 880, right: 1184 }
  expect(besidePlacementOf(lower, size, view)?.top).toBe(792 - 300)
  // Only a sliver of the line shows, the rest is under the end of the window: the card ends with the window.
  const sliver = { top: 790, bottom: 830, left: 880, right: 1184 }
  const low = besidePlacementOf(sliver, size, view)
  expect(low?.top).toBe(800 - 300)
  expect((low?.top ?? 0) + size.height).toBeGreaterThan(sliver.top)
  // A card as tall as its room stays in the window all the same.
  expect(besidePlacementOf(sliver, { width: 320, height: 768 }, view)?.top).toBe(800 - 768)
  expect(besidePlacementOf(sliver, { width: 320, height: 2000 }, view)).toMatchObject({ top: MARGIN, maxHeight: 768 })
})
