import { useSyncExternalStore } from 'react'

// Which task is open in the panel at the right, for the card or the row that was pressed: it shows that without the list
// around it being drawn again.

let open: string | null = null
const listening = new Set<() => void>()

export function setOpenTask(workspaceId: string | null): void {
  if (open === workspaceId) return
  open = workspaceId
  for (const listener of listening) listener()
}

const subscribe = (listener: () => void) => {
  listening.add(listener)
  return () => void listening.delete(listener)
}

/** The task whose chat is in the panel at the right now, for a list that draws its rows itself. */
export const useOpenTask = (): string | null => useSyncExternalStore(subscribe, () => open)

/** Whether the chat of this task is the one in the panel at the right now. */
export const useIsOpen = (workspaceId: string): boolean => useSyncExternalStore(subscribe, () => open === workspaceId)
