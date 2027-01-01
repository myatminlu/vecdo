import type { EngineClient } from '@vecdo/client'
import type { Account, Settings } from '@vecdo/protocol'
import { useCallback, useEffect, useState } from 'react'
import { useConnect } from '../accounts/connecting.ts'
import { useSignIns } from '../accounts/sign-ins.ts'
import { noAccount } from '../composer/choice.ts'
import { accountOf, type FoundLogin, foundLogins, type ProjectChoice, projectChoices } from './plan.ts'

/** What is on this computer already, for the setup. */
export interface Here {
  /** The agents have been looked for, or nobody waits for that any more. */
  knowsLogins: boolean
  /** The same of the projects. */
  knowsProjects: boolean
  /** Who is signed in to a CLI and is no account of Vecdo yet. */
  logins: readonly FoundLogin[]
  /** The accounts that can be used. */
  accounts: readonly Account[]
  /** All of them, also those that are signed out. */
  all: Account[]
  /** The projects with old chats, the one used last first. */
  projects: readonly ProjectChoice[]
  settings: Settings | null
  /** Why something of it could not be found. The user goes on all the same, or looks again. */
  problem: string | null
  again: () => void
  /** Asks for the accounts anew, like after one was added. */
  refresh: () => void
  tickLogin: (login: FoundLogin, use: boolean) => void
  tickProject: (project: ProjectChoice, use: boolean) => void
}

/** So long the setup waits for it at most. A CLI that hangs, or a slow disk, keeps nobody there. */
const LOOKING_MS = 15_000
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What is found once more, like after the connection was lost, with what the user had said of it. */
const asBefore = <T extends { id: string; use: boolean }>(before: readonly T[] | null, now: T[], key: keyof T): T[] =>
  now.map((one) => {
    const known = before?.find((other) => other[key] === one[key])
    return known ? { ...one, id: known.id, use: known.use } : one
  })

export function useHere(client: EngineClient): Here {
  const [logins, setLogins] = useState<readonly FoundLogin[] | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [projects, setProjects] = useState<readonly ProjectChoice[] | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [late, setLate] = useState(false)
  const [looks, setLooks] = useState(0)

  const refresh = useCallback(() => {
    client.request('account.list', {}).then(setAccounts, () => {}) // the next one says it
  }, [client])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `looks` is the user who looks again
  useEffect(() => {
    let gone = false
    const fail = (error: unknown) => !gone && setProblem(messageOf(error))
    setProblem(null)
    const timer = setTimeout(() => setLate(true), LOOKING_MS)
    client.request('settings.get', {}).then((now) => !gone && setSettings(now), fail)
    // Looking through the chats of the CLIs takes a moment, so nothing waits for it before it is needed.
    client
      .request('import.scan', {})
      .then((found) => !gone && setProjects((before) => asBefore(before, projectChoices(found), 'path')), fail)
    const known = client.request('account.list', {}).catch(() => [])
    Promise.all([client.request('agent.list', {}), known]).then(
      ([agents, there]) => {
        if (gone) return
        const found = foundLogins(agents)
        setLogins((before) => asBefore(before, found, 'family'))
        setAccounts(there)
        // Signed in while the app was closed: the engine does not know it yet.
        for (const login of found) {
          const account = accountOf(login, there)
          if (account && !account.info?.signedIn)
            client.request('account.check', { id: account.id }).then(refresh, () => {})
        }
      },
      (error: unknown) => {
        if (gone) return
        setLogins((before) => before ?? [])
        setProblem(messageOf(error))
      },
    )
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [client, looks, refresh])

  // An account that was connected here, in another window or in the terminal.
  const step = useConnect(client)?.step
  const signIns = useSignIns(client).length
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what may have brought one
  useEffect(() => {
    if (logins) refresh()
  }, [step, signIns])
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  return {
    knowsLogins: logins !== null || late,
    knowsProjects: projects !== null || problem !== null || late,
    logins: (logins ?? []).filter((login) => !accountOf(login, accounts)),
    accounts: accounts.filter((account) => noAccount([account]) === null),
    ...{ all: accounts, projects: projects ?? [], settings, problem, refresh },
    again: () => setLooks(looks + 1),
    tickLogin: ({ family }, use) =>
      setLogins((all) => all?.map((one) => (one.family === family ? { ...one, use } : one)) ?? null),
    tickProject: ({ path }, use) =>
      setProjects((all) => all?.map((one) => (one.path === path ? { ...one, use } : one)) ?? null),
  }
}
