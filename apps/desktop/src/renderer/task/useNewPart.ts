import type { Chat } from '@vecdo/protocol'
import { type RefObject, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import { keysToView } from '../parts/pane.ts'
import { Reading } from '../shell/reading.ts'
import { Under } from '../shell/under.ts'
import type { AtEnd, Up } from './at-end.ts'
import {
  drawnTo,
  lineOf,
  type NewLine,
  type Now,
  newsSince,
  type Place,
  type Shown,
  type Side,
  sawOf,
  type Visit,
  visitOf,
  wroteIn,
} from './new-part.ts'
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
  /** How much came since they were at the end of the chat. */
  fresh: number
  /** Goes there. `byKeys`: with the keyboard, which then goes on from there. */
  go: (byKeys: boolean) => void
  /** The same to the end of the chat. */
  toEnd: (byKeys: boolean) => void
}

/** They want to go to a line to which the chat has to be read back first. */
interface Wish {
  /** Where the part begins that the line is of (`Part.from`): the line of another one, like in another chat, is not meant. */
  of: Place
  /** What they pressed with the keys, `null` with the mouse. The line gets the keys, unless they have gone elsewhere since. */
  keys: Element | null
  /** Whether they have left the chat alone since. */
  isAlone: () => boolean
  /** It was read back, or as far as that went. */
  isRead: boolean
}

/** Whether the keys are where they were then, or nowhere, because what had them is gone. */
const hasKeys = ({ keys }: Wish): boolean =>
  keys !== null && (document.activeElement === keys || document.activeElement === document.body)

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
  /** Reads the chat back to this place, after which it is new. */
  readBack: (to: Place) => Promise<void>
}): NewPart {
  const under = useContext(Under)
  const { seen, onSaw, onRead, sawTasks } = useContext(Reading)
  const [visit, setVisit] = useState<Visit | null>(null)
  /** On which side the line is that was drawn last, and of which part it was. */
  const [place, setPlace] = useState<{ of: Place; at: Side } | null>(null)
  const sideOf = (from: Place | null | undefined) => (place && place.of === from ? place.at : null)
  const looked = { seen: seen && !under && !hidden, up: up !== null && up.end !== 'shows', sends }
  const hasNews: Now['hasNews'] = (part) => lineOf(shown, { part, unread: false }) !== null
  const [drawn, wrote] = useMemo(() => [drawnTo(shown), wroteIn(shown.blocks)], [shown])
  const knew = (chat && sawTasks.get(chat.id)) ?? null
  const now = chat && visitOf(visit, { ...looked, chat, drawn, wrote, line: sideOf(visit?.part?.from), hasNews, knew })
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
  const saw = now && now.sees !== 'all' ? now.saw.seq : null
  useEffect(() => {
    if (id !== null) onSaw(id, saw)
  }, [id, saw, onSaw])
  useEffect(() => () => (id === null ? undefined : onSaw(id, null)), [id, onSaw])

  // Of an answer that is being written the engine hears only once they look away from that, and not with each word.
  const had = now && !now.byHand ? sawOf(now, drawn).seq : 0
  const hadOfTasks = now ? sawOf(now, drawn).at : 0
  useEffect(() => {
    if (id !== null && hadOfTasks > 0) sawTasks.set(id, hadOfTasks)
  }, [id, hadOfTasks, sawTasks])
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
  const [wish, setWish] = useState<Wish | null>(null)
  useLayoutEffect(() => {
    if (!wish) return
    const goes = wish.of === of && wish.isAlone()
    if (goes && above === null && !wish.isRead) return
    setWish(null)
    if (goes && above !== null) return goTo(hasKeys(wish))
    // It could not be read back to the line: at its top the chat says so, with another try.
    if (goes && found) return end.scroller.current?.scrollTo({ top: 0, behavior: 'auto' })
    // Nothing of what came there is anything to read, like steps. So there is no line.
    if (goes) setVisit((last) => last && { ...last, part: null })
    end.stay()
  })
  const go = (byKeys: boolean) => {
    if (above !== null) return goTo(byKeys)
    if (of === null) return
    // Until then nothing moves what they see. And nothing far up in a long chat goes, as it does while that shows its end.
    end.leave()
    const keys = byKeys ? document.activeElement : null
    const next: Wish = { of, keys, isAlone: end.leftAlone(), isRead: false }
    setWish(next)
    // It is drawn together with what was read, so that one look says whether the line is there.
    void readBack(of).then(() => setWish((last) => (last === next ? { ...next, isRead: true } : last)))
  }

  const at = sideOf(of)
  const side = above === null ? 'above' : at === 'shows' ? null : at
  const way = found && side && !now?.passed ? { side, count: found.count, more: above === null } : null
  const fresh = useMemo(() => (now && now.sees !== 'all' ? newsSince(shown, now.saw) : 0), [shown, now])
  return { inChat, way, fresh, go, toEnd }
}
