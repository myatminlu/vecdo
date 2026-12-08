// Where the items of a list go while one of them is dragged to another place. No DOM here, so that tests can check it.

/** Where an item starts along the list, and how long it is, when the drag starts. */
export interface Place {
  start: number
  size: number
}

/**
 * Where the item that started at `from` belongs now that it has moved by `moved`: before the first other item whose
 * middle it has not passed.
 */
export function placeOf(places: Place[], from: number, moved: number): number {
  const self = places[from]
  if (!self) return from
  const middle = self.start + self.size / 2 + moved
  return places.filter((place, index) => index !== from && place.start + place.size / 2 < middle).length
}

/** How far each item is moved while the one at `from` would land at `to`. The dragged one is left out. */
export function shiftsOf(places: Place[], from: number, to: number): number[] {
  const self = places[from]
  const next = places[from + 1] ?? places[from - 1]
  // The room it takes, with the gap after it.
  const room =
    self && next ? Math.abs(next.start - self.start) - (next.start > self.start ? 0 : next.size - self.size) : 0
  return places.map((_, index) => {
    if (index === from) return 0
    if (from < to && index > from && index <= to) return -room
    if (to < from && index >= to && index < from) return room
    return 0
  })
}

/** How far the dragged one moves from where it started to where it lands. */
export function landingOf(places: Place[], from: number, to: number): number {
  const self = places[from]
  const target = places[to]
  if (!self || !target) return 0
  // It ends where the last one it passes ended, or starts where the first one it passes started.
  return to > from ? target.start + target.size - self.size - self.start : target.start - self.start
}
