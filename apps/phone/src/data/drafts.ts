import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { tell } from '@/lock/question'
import { safe } from '@/phone/safe'
import { WORDS } from '@/words/all'
import { Drawer, type Unsent } from './drawer'
import { kept } from './kept'
import type { Attached } from './world'

// What the user wrote and did not send yet, by the place where they write it. It stays when they look at something else,
// and is only in the memory of the app. Of all of it only what they began to note outlives the app, in the drawer.

const NOTHING: Unsent = { text: '', files: [] }
export const isNothing = ({ text, files }: Unsent) => text === '' && files.length === 0

const unsent = new Map<string, Unsent>()
const listeners = new Set<() => void>()

export const unsentAt = (place: string): Unsent => unsent.get(place) ?? NOTHING
/** The files that wait with the words at any place. */
export const filesUnsent = (): readonly Attached[] => [...unsent.values()].flatMap(({ files }) => files)

export function setUnsent(place: string, change: Partial<Unsent>): void {
  unsent.set(place, { ...unsentAt(place), ...change })
  for (const listener of listeners) listener()
  if (NOTES.includes(place)) keepSoon()
}
/** What becomes of the files that are there in that moment: a photo comes long after the user asked for it. */
export type FilesChange = (before: readonly Attached[]) => readonly Attached[]
export const setFiles = (place: string, change: FilesChange): void =>
  setUnsent(place, { files: change(unsentAt(place).files) })

/** One below the other, so that neither is lost. */
const both = (first: Unsent, second: Unsent): Unsent => ({
  text: [first.text, second.text].filter(Boolean).join('\n'),
  files: [...first.files, ...second.files],
})
/** What was written at one place goes to another one, below what waits there. */
export function moveUnsent(from: string, to: string): void {
  const moved = unsentAt(from)
  if (from === to || isNothing(moved)) return
  setUnsent(to, both(unsentAt(to), moved))
  setUnsent(from, NOTHING)
}
/** All of it goes with the computer that it was for, but what they noted, which is of the user and of no computer. */
export function forgetUnsent(): void {
  for (const place of [...unsent.keys()]) if (!NOTES.includes(place)) unsent.delete(place)
  for (const listener of listeners) listener()
}

export const useUnsent = (place: string): Unsent =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => unsentAt(place),
  )

/** Where the user notes an idea: on the page of the ideas, and in the sheet for something new. */
export const IDEAS = 'ideas'
export const NEW_IDEA = 'new-idea'
const NOTES: readonly string[] = [IDEAS, NEW_IDEA]
/** Where they write to the bot: in its chat and in the strip that leads there. */
export const BOT = 'bot'

let about = ''
/** Begins what the user writes to the bot with what it is about. What they wrote there before stays, behind it. */
export function askAbout(words: string): void {
  const { text } = unsentAt(BOT)
  // An earlier beginning that they wrote nothing to is for something else.
  setUnsent(BOT, { text: text === about ? words : text.startsWith(words) ? text : words + text })
  about = words
}
/** Takes that beginning away again where they wrote nothing to it. It would stand in the strip of every page. */
export function askNothing(): void {
  const { text, files } = unsentAt(BOT)
  if (text !== '' && text === about && files.length === 0) setUnsent(BOT, { text: '' })
}

export const drawer = new Drawer(safe, (lost) => {
  const { ideas } = WORDS[kept().language]
  if (lost === 'idea') tell(ideas.lost, ideas.lostWhy)
  else tell(ideas.filesLost, ideas.filesLostWhy(lost.join(', ')))
})

/** What the drawer has of each of `NOTES`, once it has said so. Only what is something else by then is written. */
const held = new Map<string, Unsent>()

/** What the user began to note is there again when the app comes back, however it was closed. */
function takeBegun(place: string) {
  const take = (begun: Unsent | null) => {
    const wrote = unsentAt(place)
    if (begun) setUnsent(place, both(begun, wrote))
    // What could not be opened stays in the drawer until they write something new here.
    held.set(place, isNothing(wrote) ? unsentAt(place) : (begun ?? NOTHING))
  }
  drawer.begun(place, take).catch(() => take(null))
}
function keepBegun() {
  for (const [place, had] of held) {
    const has = unsentAt(place)
    if (has === had) continue
    held.set(place, has)
    // What failed is tried again the next time.
    drawer.begin(place, has).catch(() => held.set(place, had))
  }
}
let soon: ReturnType<typeof setTimeout> | undefined
/** A moment after the last letter. What they kept as an idea is in the drawer as that by then. */
function keepSoon() {
  clearTimeout(soon)
  soon = setTimeout(keepBegun, 1000)
}
for (const place of NOTES) takeBegun(place)
// The system may close the app at any time once it is out of sight, and says nothing then.
AppState.addEventListener('change', (state) => {
  if (state !== 'active') keepBegun()
})
