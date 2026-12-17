import type { EngineClient } from '@vecdo/client'
import type { Chat, Workspace } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import { stillFinished } from './clean-up-plan.ts'

/** Not while the window opens, which has enough to do. */
const FIRST_MS = 15_000
/** Looking reads every task with git, so not often. What was cleaned up meanwhile leaves the count at once. */
const EVERY_MS = 30 * 60_000

/** The tasks that are finished and still have folders, for the sidebar. An older engine, which cannot say, has none. */
export function useFinished(client: EngineClient, workspaces: readonly Workspace[], chats: readonly Chat[]): string[] {
  const [found, setFound] = useState<string[]>([])
  useEffect(() => {
    let gone = false
    const look = () =>
      void client.request('storage.finished', { quick: true }).then(
        ({ tasks }) => {
          if (!gone) setFound(tasks.filter(({ finished }) => finished).map(({ workspaceId }) => workspaceId))
        },
        () => {},
      )
    const first = setTimeout(look, FIRST_MS)
    const again = setInterval(look, EVERY_MS)
    return () => {
      gone = true
      clearTimeout(first)
      clearInterval(again)
    }
  }, [client])
  return stillFinished(found, workspaces, chats)
}
