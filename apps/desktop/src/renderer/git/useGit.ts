import type { EngineClient } from '@vecdo/client'
import type { Result } from '@vecdo/protocol'
import { useCallback, useEffect, useState } from 'react'

// Whether this computer has git, which every task needs, and the way to it where it has none, the same in the setup, in a
// new conversation and at a task that could not start. On Windows one comes by itself, as the owner decided on
// 2026-12-26. On a Mac Vecdo gets one only once the user presses the button that says what it is and where it is from.

export interface GitHere {
  /** `null` until the engine said it. */
  there: boolean | null
  /** It comes now: how far it is, from 0 to 1, `null` before anybody knows, and since when this window sees it. */
  comes: { part: number | null; since: number } | null
  /** The one that Vecdo gets once the user says so: who it is from, and how large the download is. */
  offer: { from: string; bytes: number } | null
  /** Why it did not come, and what helps. */
  problem: string | null
  /** Gets it. */
  get: () => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
/** So often this looks how far it is. */
const LOOK_MS = 1_000

/** `client`: `null` where nobody asks for it, like at a task on Windows, each try of which gets git by itself. */
export function useGit(client: EngineClient | null): GitHere {
  const [found, setFound] = useState<Result<'git.find'> | null>(null)
  /** This window asked for it, and waits for the end of that. */
  const [asks, setAsks] = useState(false)
  const [since, setSince] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)

  const look = useCallback(async () => client?.request('git.find', {}).then(setFound, () => {}), [client])
  useEffect(() => {
    void look()
    // Installed meanwhile, like in the terminal.
    const again = () => void look()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [look])

  const there = found ? found.path !== null : null
  const part = found?.getting ?? null
  const comes = there !== true && (asks || part !== null)
  useEffect(() => {
    if (!comes) return
    setSince(Date.now())
    const timer = setInterval(() => void look(), LOOK_MS)
    return () => clearInterval(timer)
  }, [comes, look])

  const get = () => {
    if (asks || !client) return
    setAsks(true)
    setProblem(null)
    client
      .request('agent.install', { what: 'git' })
      .then(({ ok, output, help }) => {
        // The last line of what it said, and what the user can do then.
        if (!ok) setProblem([output.split('\n').filter(Boolean).at(-1), help].filter(Boolean).join(' '))
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .then(look)
      .finally(() => setAsks(false))
  }

  return {
    there,
    comes: comes ? { part, since: since || Date.now() } : null,
    offer: there === false && found?.offer ? found.offer : null,
    problem: there ? null : problem,
    get,
  }
}

/**
 * Whose name git writes beside each version: `undefined` until it is known, and `null` when nobody has said it, so that
 * the user is asked. `wanted`: a screen needs it now. It looks again when `anew` changes, like once GitHub is connected.
 */
export function useAuthor(client: EngineClient, wanted: boolean, anew: unknown): string | null | undefined {
  const [author, setAuthor] = useState<string | null | undefined>(undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `anew` is what may have changed it
  useEffect(() => {
    if (!wanted) return
    let gone = false
    client.request('git.find', { author: true }).then(
      (found) => !gone && setAuthor(found.author ?? null),
      () => !gone && setAuthor(null),
    )
    return () => {
      gone = true
    }
  }, [client, wanted, anew])
  return author
}
