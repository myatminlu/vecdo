import { useReducer, useRef } from 'react'

/**
 * A list of ids that the user ticks, as the engine keeps it (`kept`), with what was clicked since, until the engine has
 * answered. What the window has of the engine comes later than a quick second click, which would begin from a list
 * without the first one and undo it. `send` gives the whole list to the engine, and ends once it has answered, also
 * when it refused: then the tick shows again what the engine has.
 */
export function useTicks(
  kept: readonly string[],
  send: (ids: string[]) => Promise<unknown>,
): { ids: string[]; tick: (id: string, on: boolean) => void } {
  const clicks = useRef(new Map<string, { on: boolean }>())
  const [, redraw] = useReducer((times: number) => times + 1, 0)
  const now = () => {
    const ids = kept.filter((id) => clicks.current.get(id)?.on !== false)
    return [...ids, ...[...clicks.current].flatMap(([id, { on }]) => (on && !ids.includes(id) ? [id] : []))]
  }
  const tick = (id: string, on: boolean) => {
    const click = { on }
    clicks.current.set(id, click)
    redraw()
    void send(now()).finally(() => {
      // A later click on the same one counts until it is answered itself.
      if (clicks.current.get(id) !== click) return
      clicks.current.delete(id)
      redraw()
    })
  }
  return { ids: now(), tick }
}
