import { Effort } from '@vecdo/protocol'

// The effort last chosen for each model, as Menu / Effort says: "The choice is kept for each model." It belongs to this
// window, like the folded projects of the sidebar.

const KEY = 'vecdo.efforts'

function read(): Record<string, Effort> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (typeof kept !== 'object' || kept === null) return {}
    return Object.fromEntries(Object.entries(kept).filter(([, effort]) => Effort.safeParse(effort).success))
  } catch {
    return {}
  }
}

export const rememberedEffort = (modelKey: string): Effort | undefined => read()[modelKey]

export function rememberEffort(modelKey: string, effort: Effort | null): void {
  const kept = read()
  if (effort) kept[modelKey] = effort
  else delete kept[modelKey]
  localStorage.setItem(KEY, JSON.stringify(kept))
}
