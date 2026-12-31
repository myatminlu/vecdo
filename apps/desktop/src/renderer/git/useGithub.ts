import type { EngineClient } from '@vecdo/client'
import { type DeviceCode, type GithubState, RequestError } from '@vecdo/protocol'
import { useCallback, useEffect, useState } from 'react'

// Whether GitHub is connected, and connecting it. The user signs in themselves, in their own browser, with a code that
// stands here: Vecdo never sees their password, and GitHub's own tool keeps the sign-in. The engine connects once at a
// time, and every window shows how far that is. This only looks: a sign-in begins with a press of the user alone.

export interface GithubHere {
  /** `null` until GitHub answered. */
  state: GithubState | null
  /** What runs now, `null` when nothing does. */
  connecting: {
    /** Vecdo gets the tool of GitHub, the sign-in begins, or it waits for the user in their browser. */
    step: 'gets' | 'begins' | 'waits'
    since: number
    part: number | null
    /** What the user enters on the page, once it is there. */
    code: (Pick<DeviceCode, 'code' | 'page'> & { until: number }) | null
  } | null
  /** Who is signed in. */
  name: string | null
  /** Why it did not connect. */
  problem: string | null
  /** The user cancelled it here, and nothing was changed. */
  cancelled: boolean
  /** The page of GitHub was opened from here for this code. */
  opened: boolean
  connect: () => void
  stop: () => void
  /** Copies the code, and opens the page on which the user pastes it. */
  open: () => void
}

/** Why GitHub gave nothing: nobody is signed in here, or its tool is not there yet. "Connect GitHub" helps with both. */
export const isNotConnected = (error: unknown) =>
  error instanceof RequestError && (error.code === 'unauthorized' || error.code === 'not_found')

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const LOOK_MS = 1_000
/** The time that a step began, from how long it runs: the answers of the engine take a moment, so nearly the same is it. */
const SAME_MS = 2_000

export function useGithub(client: EngineClient): GithubHere {
  const [state, setState] = useState<GithubState | null>(null)
  const [code, setCode] = useState<NonNullable<GithubHere['connecting']>['code']>(null)
  const [since, setSince] = useState(0)
  /** This window asked for it, and waits for the end of that. */
  const [asks, setAsks] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const [opened, setOpened] = useState<string | null>(null)

  const look = useCallback(async () => {
    const now = await client.request('github.state', {}).catch(() => null)
    if (!now) return
    const given = now.connecting?.step === 'waits' ? await client.request('github.code', {}).catch(() => null) : null
    setState(now)
    setCode((last) => {
      if (!given) return null
      const until = Date.now() + given.left
      const isSame = last?.code === given.code && Math.abs(last.until - until) < SAME_MS
      return isSame ? last : { code: given.code, page: given.page, until }
    })
    const began = Date.now() - (now.connecting?.ms ?? 0)
    setSince((last) => (Math.abs(last - began) < SAME_MS ? last : began))
  }, [client])
  useEffect(() => void look(), [look])

  const runs = asks || state?.connecting != null
  useEffect(() => {
    if (!runs) return
    const timer = setInterval(() => void look(), LOOK_MS)
    return () => clearInterval(timer)
  }, [runs, look])

  const connect = () => {
    if (asks) return
    setAsks(true)
    setProblem(null)
    setCancelled(false)
    setOpened(null)
    setSince(Date.now())
    client
      .request('github.connect', {})
      .then(
        ({ name }) => setCancelled(name === null),
        (error: unknown) => setProblem(messageOf(error)),
      )
      .then(look)
      .finally(() => setAsks(false))
    void look()
  }
  const stop = () => {
    // Like that the code was not copied, which is about nothing any more.
    setProblem(null)
    void client.request('github.stop', {}).then(look, () => {})
  }
  const open = async () => {
    if (!code) return
    setProblem(null)
    try {
      await navigator.clipboard.writeText(code.code)
    } catch {
      // The code stands before them, so the page opens all the same.
      setProblem('Vecdo could not copy the code. Type it on the page as it stands here.')
    }
    await client.request('github.openPage', {}).then(
      () => setOpened(code.code),
      (error: unknown) => setProblem(messageOf(error)),
    )
  }

  const now = state?.connecting ?? (asks ? { step: 'begins' as const, part: null } : null)
  return {
    state,
    connecting: now && { step: now.step, part: now.part, since: since || Date.now(), code },
    ...{ name: state?.name ?? null, problem: problem ?? null, cancelled, connect, stop },
    opened: code !== null && opened === code.code,
    open: () => void open(),
  }
}
