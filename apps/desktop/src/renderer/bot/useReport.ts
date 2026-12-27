import { type RefObject, useLayoutEffect, useRef } from 'react'
import type { Block } from '../task/transcript.ts'

/** So far under the top of the chat a report begins. */
const OVER_PX = 14

/** The report that ends the chat. `null`: something else is the last in it. */
export function lastReportOf(blocks: readonly Block[]): string | null {
  const last = blocks.at(-1)
  return last?.type === 'goal' && last.report ? last.key : null
}

/**
 * A chat shows its end. A report that is the last in it shows from its beginning instead, when it is longer than there is
 * room for: what came of the goal stands there, and the end would hide it. Once for each report, never for who reads
 * further up, and not beside something else that has to be read first (`waits`).
 */
export function useReportBegins(
  scroller: RefObject<HTMLElement | null>,
  following: RefObject<boolean>,
  report: string | null,
  waits: boolean,
): void {
  const shown = useRef<string | null>(null)
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box || report === null || waits || shown.current === report) return
    const card = box.querySelector(`[data-report="${CSS.escape(report)}"]`)
    if (!card) return
    shown.current = report
    if (!following.current) return
    const top = card.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - OVER_PX
    if (top >= box.scrollHeight - box.clientHeight) return
    following.current = false
    box.scrollTop = top
  }, [scroller, following, report, waits])
}
