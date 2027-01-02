import { File, Paths } from 'expo-file-system'
import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { language as chosenInSystem, setLanguage } from '@/phone'
import { DEFAULT_LANGUAGE, isLanguage, type Language } from '@/words/languages'
import type { GroupBy } from './views'

// What this phone keeps over a restart: how the user likes the app, and whether it shows the demo. Nothing of a task, a
// chat or a computer stands in it, so a copy of it in a backup says nothing.

export type LookChoice = 'system' | 'light' | 'dark'
export interface Kept {
  language: Language
  look: LookChoice
  /** Asks who holds the phone when the app opens. */
  lock: boolean
  /** Which computer the app shows: none yet, or the pretended one. */
  shows: 'nothing' | 'demo'
  /** How the board shows the tasks. */
  board: 'columns' | 'list'
  groupBy: GroupBy
}

/** The same twice, written one after the other: when the phone goes out in the middle of one, the other is whole. */
const files = ['vecdo.json', 'vecdo.json~'].map((name) => new File(Paths.document, name))
const listeners = new Set<() => void>()
let now: Kept = read()

function read(): Kept {
  let found: Partial<Record<keyof Kept, unknown>> | null = null
  const there = files.filter(({ exists }) => exists)
  for (const file of there) {
    try {
      found ??= JSON.parse(file.textSync())
    } catch {
      // It was cut off. The app begins anew without the other one too, which loses only what is chosen again.
    }
  }
  const { language, look, lock, shows, board, groupBy } = found ?? {}
  return {
    language: chosenInSystem() ?? (isLanguage(language) ? language : DEFAULT_LANGUAGE),
    look: look === 'light' || look === 'dark' ? look : 'system',
    // Where nobody can tell any more whether it was on, it is.
    lock: found ? lock === true : there.length > 0,
    shows: shows === 'demo' ? 'demo' : 'nothing',
    board: board === 'list' ? 'list' : 'columns',
    groupBy: groupBy === 'project' || groupBy === 'day' ? groupBy : 'state',
  }
}

function become(change: Partial<Kept>): void {
  now = { ...now, ...change }
  for (const listener of listeners) listener()
}

export function keep(change: Partial<Kept>): void {
  become(change)
  if (change.language) setLanguage(change.language)
  try {
    for (const file of files) file.writeSync(JSON.stringify(now))
  } catch {
    // A full phone. What was chosen counts until the app is closed.
  }
}

// The settings of the phone have the language of each app too, and Vecdo stays open behind them.
AppState.addEventListener('change', (state) => {
  const language = state === 'active' ? chosenInSystem() : null
  if (language && language !== now.language) become({ language })
})

export const kept = (): Kept => now

export const useKept = (): Kept =>
  useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, kept)
