import { expect, test } from 'vitest'
import { GAP, MARGIN, MENU_INSET, placementOf, sidePlacementOf } from '../src/renderer/parts/placing.ts'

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
