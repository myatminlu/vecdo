import { useEffect, useState } from 'react'

/** What stands beside the chat of a page, like its tools, while the chat of another task may have its room. */
export interface Yields {
  /** It shows, beside its chat or over it. */
  shows: boolean
  /** It lies over its own chat, because the other one has its room. */
  over: boolean
  /** The user left it open, and it comes back with the room. */
  waits: boolean
  set: (open: boolean) => void
}

/**
 * The tools of a page, or the tasks at the chat of Vecdo Bot, give way where the chat of another task comes in and not all
 * of it has room (`crowded`), and are there again as they were when that goes. Meanwhile the user can lay them over their own
 * chat, never over the other one. Vecdo Bot at the end of the Board gives way like this in a narrow window.
 */
export function useYields(open: boolean, onOpen: (open: boolean) => void, crowded: boolean): Yields {
  const [over, setOver] = useState(false)
  // With the room back it stands beside its chat again, also when it was only opened meanwhile: the user looks at it.
  useEffect(() => {
    if (!over || crowded) return
    setOver(false)
    if (!open) onOpen(true)
  })
  return {
    shows: crowded ? over : open || over,
    over: crowded && over,
    waits: crowded && open && !over,
    set: crowded ? setOver : onOpen,
  }
}
