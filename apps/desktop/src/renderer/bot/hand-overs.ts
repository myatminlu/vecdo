import { createContext } from 'react'

/** A task on the card with which the user hands it to Vecdo Bot, as it is now. */
export interface HandedTask {
  id: string
  name: string
  project: string
  /** `taken`: the user can take it back. `with`: it is led with its main chat, and comes back with that. */
  led: 'no' | 'taken' | 'with'
}

/** What the card needs of the tasks, and how the user hands them over. `null`: not in the chat of the bot. */
export const HandOvers = createContext<{
  /** `null`: the task is gone or archived. */
  find: (workspaceId: string) => HandedTask | null
  /** Whether the bot is on, so that a task can be handed over at all. */
  on: boolean
  /** Whether it answers the questions of its tasks, which the card says. */
  answering: boolean
  hand: (workspaceId: string, to: boolean) => Promise<unknown>
} | null>(null)
