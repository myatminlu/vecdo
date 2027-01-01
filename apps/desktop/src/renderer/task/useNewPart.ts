import type { Chat } from '@vecdo/protocol'
import { type RefObject, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import { keysToView } from '../parts/pane.ts'
import { Reading } from '../shell/reading.ts'
import { Under } from '../shell/under.ts'
import type { AtEnd, Up } from './at-end.ts'
import { lineOf, type NewLine, type Now, type Shown, sawOf, type Visit, visitOf } from './new-part.ts'
import { bringTo, watchSide } from './to-line.ts'

/** The line as the chat draws it: the block above which it stands, `null` for none, and what the line itself is given. */
export interface LineInChat {
  above: string | null
  line: RefObject<HTMLDivElement | null>
}

export interface NewPart {
  /** The same object while the line stays where it is, because a letter in the composer draws nothing of the chat. */
  inChat: LineInChat
  /**
   * The way to the line, as long as the user has not come to it: on which side it is, and how much is new. `more`: it is
   * further up than the chat is read, so there is more than that.
   */
  way: { side: 'above' | 'below'; count: number; more: boolean } | null
  /** Goes there. `byKeys`: with the keyboard, which then goes on from there. */
  go: (byKeys: boolean) => void
  /** The same to the end of the chat. */
  toEnd: (byKeys: boolean) => void
}

/** What is new to the user in a chat on the screen (new-part.ts), with the line above it and the way there. */
export function useNewPart({
  chat,
  shown,
  hidden = false,
  sends,
  up,
  end,
  readBack,
}: {
  chat: Chat | null
  /** What is read of it, the same object while nothing of that changed. */
  shown: Shown
  /** Something else stands in the place of the chat, like a file. */
  hidden?: boolean
  /** The user is sending something. */
  sends: boolean
  up: Up | null
  end: AtEnd
  /** Reads the chat back to this event, the first that is new. */
  readBack: (seq: number) => Promise<void>
}): NewPart {
  const under = useContext(Under)
  const { seen, onSaw, onRead } = useContext(Reading)
  const [visit, setVisit] = useState<Visit | null>(null)
  const [place, setPlace] = useState<Now['line']>(null)
  const looked = { seen: seen && !under && !hidden, up: up !== null && up.end !== 'shows', line: place, sends }
  const hasNews: Now['hasNews'] = (part) => lineOf(shown, { part, unread: false }) !== null
  const drawn = shown.events.at(-1)?.seq ?? 0
  const now = chat && visitOf(visit, { ...looked, chat, drawn, hasNews })
  // Before anything is drawn with it. Asked again with the same it stays the same.
  if (now !== visit) setVisit(now)

  const [part, unread] = [now?.part ?? null, now?.unread ?? false]
  const found: NewLine | null = useMemo(() => lineOf(shown, { part, unread }), [shown, part, unread])
  const line = useRef<HTMLDivElement>(null)
  const above = found?.key ?? null
  const inChat = useMemo<LineInChat>(() => ({ above, line }), [above])
  const of = part?.from ?? null

  // biome-ignore lint/correctness/useExhaustiveDependencies: above another block it stands somewhere else
  useEffect(() => {
    const box = end.scroller.current
    if (!line.current || !box || of === null) return
    return watchSide(box, line.current, (at) =>
      setPlace((last) => (last?.of === of && last.at === at ? last : { of, at })),
    )
  }, [end, of, above])

  // What they have not seen stays unread, in every app.
  const id = chat?.id ?? null
  const saw = now && now.sees !== 'all' ? now.saw : null
  useEffect(() => {
    if (id !== null) onSaw(id, saw)
  }, [id, saw, onSaw])
  useEffect(() => () => (id === null ? undefined : onSaw(id, null)), [id, onSaw])

  // Of an answer that is being written the engine hears only once they look away from that, and not with each word.
  const had = now && !now.byHand ? sawOf(now, drawn) : 0
  const atEnd = now?.sees === 'all'
  /** What they had seen when it was drawn last, where that is more than the engine knows. */
  const untold = useRef<number | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time that they look away from its end, or leave it
  useEffect(
    () => () => {
      if (id !== null && untold.current !== null) onRead(id, untold.current)
    },
    [id, atEnd, onRead],
  )
  useEffect(() => {
    untold.current = chat?.readSeq !== undefined && had > chat.readSeq ? had : null
  })

  /** They want to go to the line, which comes once the chat is read back to it. */
  const wants = useRef<{ byKeys: boolean } | null>(null)
  const goTo = (byKeys: boolean) => {
    if (!line.current) return
    bringTo(end, line.current)
    if (byKeys) keysToView(line.current)
  }
  const toEnd = (byKeys: boolean) => {
    end.toEnd(lessMotion() ? 'auto' : 'smooth')
    // The button goes once the end is there, and the keys do not go with it.
    if (byKeys && end.scroller.current) keysToView(end.scroller.current)
  }
  useLayoutEffect(() => {
    if (!wants.current || above === null) return
    const { byKeys } = wants.current
    wants.current = null
    goTo(byKeys)
  })
  const go = (byKeys: boolean) => {
    if (above !== null) return goTo(byKeys)
    if (wants.current || of === null) return
    wants.current = { byKeys }
    end.leave()
    void readBack(of + 1).then(() =>
      // Once what was read is drawn, which brings them there.
      requestAnimationFrame(() => {
        if (!wants.current) return
        // It could not be read: there it is said, with another try.
        wants.current = null
        end.scroller.current?.scrollTo({ top: 0, behavior: 'auto' })
      }),
    )
  }

  const at = place && place.of === of ? place.at : null
  const side = above === null ? 'above' : at === 'shows' ? null : at
  const way = found && side && !now?.passed ? { side, count: found.count, more: above === null } : null
  return { inChat, way, go, toEnd }
}
