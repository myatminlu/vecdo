import { randomUUID } from 'expo-crypto'
import { createContext, type PropsWithChildren, use, useEffect, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { Demo } from './demo'
import { drawer, filesUnsent } from './drafts'
import { type Kept, useKept } from './kept'
import { urisIn } from './views'
import type { Source, Task, World } from './world'

const Shown = createContext<Source | null>(null)

let demo: Demo | null = null
/**
 * The demo begins anew each time that the user goes into it, but for what they noted themselves. It stands here and not in a
 * page, because Android throws all pages away while the app goes on, like when the letters get another size.
 */
function shown({ shows, language }: Kept): Demo | null {
  if (shows === 'nothing') demo = null
  else demo ??= new Demo(language, { drawer, id: randomUUID })
  return demo
}

// Whoever closes the app thinks that nothing of what they threw away is left. A page that keeps what was changed in it
// does so in the same moment, and comes first.
AppState.addEventListener('change', (state) => {
  if (state === 'background') queueMicrotask(() => drawer.tidy(() => urisIn([demo?.now(), filesUnsent()])))
})

/** Gives the screens the computer that the user chose: for now that can only be the pretended one. */
export function Sources({ children }: PropsWithChildren) {
  const now = useKept()
  const source = shown(now)
  useEffect(() => source?.speak(now.language), [source, now.language])
  return <Shown value={source}>{children}</Shown>
}

/** Only for the screens that are there once a computer is chosen. */
export function useSource(): Source {
  const source = use(Shown)
  if (!source) throw new Error('No computer is chosen')
  return source
}
export const useMaybeSource = (): Source | null => use(Shown)

export function useWorld(): World {
  const source = useSource()
  return useSyncExternalStore(
    (listener) => source.subscribe(listener),
    () => source.now(),
  )
}
export const useTask = (id: string): Task | undefined => useWorld().tasks.find((task) => task.id === id)

/** Whether the computer hears what the user does now. */
export const useIsHere = (): boolean => useWorld().computer.is === 'here'
