import type { AppAsk, AppPlace, AppSettings } from '@vecdo/protocol'
import { createContext } from 'react'
import { isNewer, type RestartWhen, type UpdateStatus } from '../../shared/updates.ts'
import type { AppearancePrefs } from '../appearance/plan.ts'
import type { NotePrefs } from '../notify/plan.ts'
import type { Route } from '../shell/plan.ts'
import { waitsFor } from '../shell/update-plan.ts'

// What Vecdo Bot asks of the app itself, because the user wrote so (`app.asked`): to open a place, to change what only the
// app keeps, like its theme, and to update itself. It stands as a line in its chat, and each app does it once: what it did
// is kept here on this computer, by the id of the line, with what was there before, for Undo.

/** What the lines need of the window. `null`: not in the chat of the bot. */
export const AppAsked = createContext<{
  go: (route: Route) => void
  /** Whether the place is still there, like a task that was not deleted. */
  isThere: (place: AppPlace) => boolean
  /** Whether the user looks at this chat, writes nothing and has nothing open over it, so that a place may open by itself. */
  mayOpen: () => boolean
  /** Whether the bot still works on its answer: the app does not restart before it has said what it does. */
  works: boolean
} | null>(null)

/** The place in the app that a line names. */
export function routeOf(place: AppPlace): Route {
  switch (place.kind) {
    case 'new':
      return { kind: 'new', projectId: null }
    case 'accounts':
      return { kind: 'accounts', adding: false }
    case 'decisions':
      return { kind: 'decisions' }
    case 'aside':
    case 'done':
      return { kind: 'decisions', tab: place.kind }
    case 'board':
    case 'automations':
    case 'ideas':
      return { kind: place.kind }
    case 'task':
      return { kind: 'task', workspaceId: place.workspaceId }
    case 'project':
      return { kind: 'project', projectId: place.projectId }
    case 'automation':
      return { kind: 'automation', id: place.id }
    case 'settings':
      return { kind: 'settings', page: place.projectId ? `project:${place.projectId}` : (place.page ?? 'general') }
  }
}

/** All that an app keeps for itself, as it is now. */
export interface AppNow {
  appearance: AppearancePrefs
  notes: NotePrefs
  spelling: boolean
  keepKeyboard: boolean
  /** `null`: this app does not update itself, like in a browser. */
  autoUpdate: boolean | null
}

/** What the settings that change are now, and nothing of the others: given back, it undoes the change. */
export function settingsBefore(now: AppNow, change: AppSettings): AppSettings {
  const before: AppSettings = {}
  if (change.theme !== undefined) before.theme = now.appearance.theme
  if (change.text !== undefined) before.text = now.appearance.text
  if (change.lessMotion !== undefined) before.lessMotion = now.appearance.lessMotion
  if (change.spelling !== undefined) before.spelling = now.spelling
  if (change.keepKeyboard !== undefined) before.keepKeyboard = now.keepKeyboard
  if (change.autoUpdate !== undefined && now.autoUpdate !== null) before.autoUpdate = now.autoUpdate
  const { kinds, ...notes } = change.notifications ?? {}
  if (change.notifications)
    before.notifications = {
      ...(notes.answers === undefined ? {} : { answers: now.notes.answers }),
      ...(notes.sound === undefined ? {} : { sound: now.notes.sound }),
      ...(notes.badge === undefined ? {} : { badge: now.notes.badge }),
      ...(kinds
        ? { kinds: Object.fromEntries(Object.keys(kinds).map((kind) => [kind, now.notes.kinds[kind as never]])) }
        : {}),
    }
  return before
}

/** How the app is with a change. */
export function settingsAfter(now: AppNow, change: AppSettings): AppNow {
  const { kinds, ...notes } = change.notifications ?? {}
  const given = <T extends object>(all: T) =>
    Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as Partial<T>
  const { theme, text, lessMotion } = change
  return {
    appearance: { ...now.appearance, ...given({ theme, text, lessMotion }) } as AppearancePrefs,
    notes: { ...now.notes, ...given(notes), kinds: { ...now.notes.kinds, ...given(kinds ?? {}) } } as NotePrefs,
    spelling: change.spelling ?? now.spelling,
    keepKeyboard: change.keepKeyboard ?? now.keepKeyboard,
    autoUpdate: now.autoUpdate === null ? null : (change.autoUpdate ?? now.autoUpdate),
  }
}

/**
 * How long after it was asked an app still does it by itself. An app that sees the chat for the first time, like on a new
 * computer, does not go through all that was ever asked there: such a line has a button.
 */
export const FRESH_MS = 60 * 60_000
/** A place opens by itself only right after the user asked for it. */
export const OPENS_MS = 60_000

/** What this app did for a line. `before`: the settings from before. `from`: the version that it updated from. */
export interface Did {
  at: number
  before?: AppSettings
  undone?: true
  from?: string
}

const KEY = 'vecdo.appAsked'
/** As many are remembered as nobody asks for within the time in which a line still does something by itself. */
const MOST = 200

const readAll = (): Record<string, Did> => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return kept !== null && typeof kept === 'object' && !Array.isArray(kept) ? (kept as Record<string, Did>) : {}
  } catch {
    return {}
  }
}
/** What this window did, also where nothing can be kept, so that nothing is done twice in it. */
let done: Record<string, Did> | null = null

export function didOf(id: string): Did | null {
  done ??= readAll()
  return Object.hasOwn(done, id) ? (done[id] ?? null) : null
}

/** Keeps what was done for a line, before it is done: a restart in the middle never does it once more. */
export function keepDid(id: string, did: Did): void {
  done ??= readAll()
  const others = Object.entries(done).filter(([one]) => one !== id)
  done = Object.fromEntries([...others.toSorted(([, a], [, b]) => a.at - b.at).slice(1 - MOST), [id, did]])
  try {
    localStorage.setItem(KEY, JSON.stringify(done))
  } catch {
    // Done once in this window all the same.
  }
}

/** What an app can do about new versions of itself, which the bridge of the window gives. */
export interface Updates {
  status(): Promise<UpdateStatus | null>
  onStatus(listener: (status: UpdateStatus) => void): () => void
  check(): void
  restart(when: RestartWhen): Promise<number>
}

/**
 * Gets the newest version and starts again with it, once: it looks, and when a version is ready it restarts, at once or
 * when no task works. Where there is none, or it fails, it stops, and the line says so from the status of the app.
 */
export async function updateApp(when: Exclude<RestartWhen, 'ask'>, updates: Updates): Promise<void> {
  const now = await updates.status()
  if (!now || now.state.kind === 'unsupported' || now.state.kind === 'elsewhere') return
  if (now.state.kind === 'ready') {
    await updates.restart(when)
    return
  }
  await new Promise<void>((over) => {
    let looked = now.state.kind === 'checking' || now.state.kind === 'downloading'
    const stop = updates.onStatus(({ state }) => {
      if (state.kind === 'checking' || state.kind === 'downloading') looked = true
      else if (state.kind === 'ready') {
        stop()
        void updates.restart(when).then(
          () => over(),
          () => over(),
        )
      } else if (looked) {
        stop()
        over()
      }
    })
    if (!looked) updates.check()
  })
}

/** How an update that was asked for stands, in a sentence. `from`: the version that ran when it was asked for. */
export function updateState(status: UpdateStatus | null, from: string): string | null {
  if (!status) return null
  if (isNewer(status.version, from)) return `Vecdo ${status.version} runs now.`
  const { state, waitingFor } = status
  switch (state.kind) {
    case 'unsupported':
      return state.why === 'built-here'
        ? 'This Vecdo was built on this computer, so it does not update itself.'
        : 'Vecdo does not update itself on this system yet.'
    case 'elsewhere':
      return 'Move Vecdo to Applications first: where it is now, it cannot update itself.'
    case 'checking':
      return 'It looks for a new version.'
    case 'downloading':
      return `It downloads ${state.progress?.version ? `Vecdo ${state.progress.version}` : 'the new version'}.`
    case 'ready':
      if (waitingFor)
        return `Vecdo ${state.version} is ready, and it starts again when ${waitingFor === 1 ? 'the task that works is' : `the ${waitingFor} tasks that work are`} done.`
      return waitingFor === 0
        ? `Vecdo ${state.version} is ready, and it starts again after ${waitsFor(status)}.`
        : `Vecdo ${state.version} is ready.`
    case 'failed':
      return `It did not work: ${state.message}`
    case 'idle':
      return `Vecdo ${status.version} is the newest.`
  }
}

/** What the line does when the user sees it: by itself, with a button, or nothing, because it is done. */
export function standsNow(ask: AppAsk, at: number, did: Did | null, now: number): 'done' | 'itself' | 'button' {
  if (ask.do === 'open') return ask.asked && did === null && now - at < OPENS_MS ? 'itself' : 'button'
  if (did) return 'done'
  return now - at < FRESH_MS ? 'itself' : 'button'
}
