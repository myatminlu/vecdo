import type { EngineClient } from '@vecdo/client'
import type { SharedFolder } from '@vecdo/protocol'
import { useCallback, useState } from 'react'
import { bridge } from '../engine.ts'

// The folders of a message before it is sent, which its agent reads where they are, as the owner chose on 2026-12-08.

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The folders of the composer: added by their paths, after the engine has looked at them. */
export function useSharedFolders(client: EngineClient, onProblem: (problem: string | null) => void) {
  const [folders, setFolders] = useState<SharedFolder[]>([])
  const add = useCallback(
    (paths: string[]) => {
      for (const path of paths) {
        client.request('folder.describe', { path }).then(
          (folder) => setFolders((now) => (now.some((each) => each.path === folder.path) ? now : [...now, folder])),
          (error: unknown) => onProblem(messageOf(error)),
        )
      }
    },
    [client, onProblem],
  )
  const remove = useCallback((path: string) => setFolders((now) => now.filter((each) => each.path !== path)), [])
  const pick = useCallback(async () => {
    const path = await bridge?.pickFolder()
    if (path) add([path])
  }, [add])
  const clear = useCallback(() => setFolders([]), [])
  return { folders, add, remove, pick, clear }
}
