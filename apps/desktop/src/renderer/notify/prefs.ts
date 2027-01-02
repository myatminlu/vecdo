import { useSyncExternalStore } from 'react'
import { type BotToldLast, type BudgetsTold, DEFAULT_PREFS, type NoteKind, type NotePrefs } from './plan.ts'

// The notifications are a matter of this app on this computer, so the choices stay here, like the folded projects.

const KEY = 'vecdo.notifications'
const listeners = new Set<() => void>()
let current = read()

/** What was chosen, with the default for what is missing or not a yes or no. */
function read(): NotePrefs {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    const yes = (value: unknown, otherwise: boolean) => (typeof value === 'boolean' ? value : otherwise)
    const kinds = (kept.kinds ?? {}) as Record<string, unknown>
    return {
      kinds: Object.fromEntries(
        Object.entries(DEFAULT_PREFS.kinds).map(([kind, on]) => [kind, yes(kinds[kind], on)]),
      ) as Record<NoteKind, boolean>,
      answers: yes(kept.answers, DEFAULT_PREFS.answers),
      sound: yes(kept.sound, DEFAULT_PREFS.sound),
      badge: yes(kept.badge, DEFAULT_PREFS.badge),
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function setNotePrefs(prefs: NotePrefs): void {
  current = prefs
  localStorage.setItem(KEY, JSON.stringify(prefs))
  for (const listener of listeners) listener()
}

const TOLD = 'vecdo.botTold'
let toldLast = readTold()

function readTold(): BotToldLast {
  const at = (value: unknown) => (typeof value === 'number' ? value : null)
  try {
    const kept = JSON.parse(localStorage.getItem(TOLD) ?? '{}') as Record<string, unknown>
    return { day: at(kept.day), halted: at(kept.halted), goals: at(kept.goals) }
  } catch {
    return { day: null, halted: null, goals: null }
  }
}

/** What Vecdo Bot told last on this computer. */
export const botToldLast = (): BotToldLast => toldLast

export function keepBotTold(told: BotToldLast): void {
  if (told.day === toldLast.day && told.halted === toldLast.halted && told.goals === toldLast.goals) return
  toldLast = told
  try {
    localStorage.setItem(TOLD, JSON.stringify(told))
  } catch {
    // Told once in this window all the same.
  }
}

const BUDGETS = 'vecdo.budgetsTold'
let budgets = readBudgets()

function readBudgets(): BudgetsTold {
  try {
    const kept = JSON.parse(localStorage.getItem(BUDGETS) ?? '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(kept).filter((one): one is [string, number] => typeof one[1] === 'number'))
  } catch {
    return {}
  }
}

/** What was told of the budgets of keys on this computer. */
export const budgetsTold = (): BudgetsTold => budgets

export function keepBudgetsTold(told: BudgetsTold): void {
  const [now, before] = [JSON.stringify(told), JSON.stringify(budgets)]
  if (now === before) return
  budgets = told
  try {
    localStorage.setItem(BUDGETS, now)
  } catch {
    // Told once in this window all the same.
  }
}

export function useNotePrefs(): NotePrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}
