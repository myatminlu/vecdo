import { useEffect, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import { SLIDE_MS } from '../parts/Slide.tsx'
import { keepWidth, keptWidth, type Laid } from './beside.ts'
import { type BoardBot, boardBot, isNarrow, keepOpen, keptOpen } from './board-bot.ts'
import { useYields } from './useYields.ts'

/** Vecdo Bot on the Board as it is now, and what the user does with it. */
export interface BoardBotNow extends BoardBot {
  /** It was folded just now, and its chat slides out. */
  leaves: boolean
  set: (open: boolean) => void
  /** The user made it as wide as this, or gives it its first width back with `null`. */
  chooseWidth: (width: number | null) => void
}

/**
 * `there`: the Board is the page, and the bot is on. `seen`: how wide the frame is, and where the columns stand in it.
 * Whether it is open is kept for a window that has room for it beside the columns. In a narrow one it is folded until the
 * user opens it, and again after they went elsewhere.
 */
export function useBoardBot(there: boolean, seen: { width: number; laid: Laid | null }): BoardBotNow | null {
  const [open, setOpen] = useState(keptOpen)
  const [chosen, setChosen] = useState(() => keptWidth('bot'))
  const [leaves, setLeaves] = useState(false)
  const keep = (next: boolean) => {
    setOpen(next)
    keepOpen(next)
  }
  const { shows, over, set } = useYields(open, keep, isNarrow(seen.width))
  useEffect(() => {
    if (!there && over) set(false)
  })
  useEffect(() => {
    if (!leaves) return
    const timer = setTimeout(() => setLeaves(false), SLIDE_MS)
    return () => clearTimeout(timer)
  }, [leaves])
  // Before the window is measured nobody knows how it stands.
  if (!there || seen.width <= 0) return null
  return {
    ...boardBot(seen.width, shows, seen.laid, chosen),
    leaves: leaves && !shows,
    set: (next) => {
      setLeaves(shows && !next && !lessMotion())
      set(next)
    },
    chooseWidth: (width) => {
      setChosen(width)
      keepWidth('bot', width)
    },
  }
}
