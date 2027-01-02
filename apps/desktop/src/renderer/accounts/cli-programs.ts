import type { EngineClient } from '@vecdo/client'
import type { Agent, Family, Settings } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import type { State } from '../parts/parts.tsx'

export type CliAction = 'install' | 'update'
type CliFamily = Exclude<Family, 'echo'>

const REFRESH_MS = 15_000
/** While an update waits or runs, so that its row says soon that it began and how it ended. */
const REFRESH_SOON_MS = 3_000
/** For how long a row says that its CLI was updated. */
const UPDATED_SHOWN_MS = 10 * 60_000
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The CLIs of which the engine says something new about an update since `before`: that one waits now, or has worked.
 * What the page was told when a button was pressed is older than that, and goes: else a row would still say "failed"
 * in red while an update of Vecdo itself waits, or after it worked. A failure is no such news: it is what the button
 * was told, which also says what to do about it.
 */
export function updateNews(before: readonly Agent[] | null, now: readonly Agent[]): Family[] {
  const said = ({ update }: Agent) => (update ? `${update.state} ${update.at}` : '')
  return now
    .filter((agent) => {
      const was = before?.find(({ family }) => family === agent.family)
      const news = agent.update !== undefined && agent.update.state !== 'failed'
      return news && was !== undefined && said(was) !== said(agent)
    })
    .map(({ family }) => family)
}

/** The CLIs on this computer for Accounts and for Settings, which show and do the same with them. */
export function useCliPrograms(client: EngineClient, paths: Settings['cliPaths'] | undefined) {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [maintenance, setMaintenance] = useState<Partial<Record<Family, CliAction>>>({})
  const [cliProblems, setCliProblems] = useState<Partial<Record<Family, string>>>({})
  const [reload, setReload] = useState(0)
  const cliPaths = JSON.stringify(paths ?? {})
  /** What the engine said last, to see what is new in what it says now. */
  const last = useRef<Agent[] | null>(null)

  // The path values and completed actions trigger a fresh scan. The timer catches background updates.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cliPaths and reload are scan invalidation keys
  useEffect(() => {
    let gone = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      let soon = false
      try {
        const found = await client.request('agent.list', { programsOnly: true })
        if (gone) return
        const news = updateNews(last.current, found)
        last.current = found
        if (news.length > 0)
          setCliProblems((now) => ({ ...now, ...Object.fromEntries(news.map((family) => [family])) }))
        setAgents(found)
        setProblem(null)
        soon = found.some((agent) => agent.maintenance || agent.update?.state === 'waiting')
      } catch (error) {
        if (!gone) setProblem(messageOf(error))
      } finally {
        if (!gone) timer = setTimeout(() => void refresh(), soon ? REFRESH_SOON_MS : REFRESH_MS)
      }
    }
    void refresh()
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [client, cliPaths, reload])

  /**
   * Installs or updates. An update whose CLI works now is not refused: the engine lets it wait until the agents of that
   * CLI have finished their turn, and the row says what it waits for (`updateNote`). One that was cancelled did not fail.
   */
  const maintain = async (family: CliFamily, action: CliAction) => {
    setMaintenance((now) => ({ ...now, [family]: action }))
    setCliProblems((now) => ({ ...now, [family]: undefined }))
    try {
      const { ok, cancelled, output, help } = await client.request('agent.install', {
        what: family,
        ...(action === 'update' && { update: true }),
      })
      if (!ok && !cancelled) {
        const reason = [output.split('\n').filter(Boolean).at(-1), help].filter(Boolean).join(' ')
        throw new Error(reason || 'The installer stopped before finishing.')
      }
    } catch (error) {
      const verb = action === 'install' ? 'Install' : 'Update'
      setCliProblems((now) => ({ ...now, [family]: `${verb} failed. ${messageOf(error)}` }))
    } finally {
      setMaintenance((now) => ({ ...now, [family]: undefined }))
      setReload((now) => now + 1)
    }
  }
  /** Ends an installation or an update that runs, or takes back one that waits. Done once the row knows how it ended. */
  const cancel = async (family: CliFamily) => {
    try {
      await client.request('agent.cancelUpdate', { what: family })
      setAgents(await client.request('agent.list', { programsOnly: true }))
    } catch (error) {
      setCliProblems((now) => ({ ...now, [family]: messageOf(error) }))
    } finally {
      setReload((now) => now + 1)
    }
  }
  return { agents, problem, maintenance, cliProblems, maintain, cancel }
}

/**
 * What the row of a CLI says about an update of it, as the owner chose on 2026-12-19 (E1), or about its installation, in
 * the place of where it is: that it waits and what for, that it runs, and how it ended. Never "failed" for an update that
 * only waits, and a real failure with what the installer said last. `more` is only for who points at its mark or hears the
 * screen. `problem`: what the page itself was told when the button was pressed. `null`: nothing to say.
 */
export function updateNote(
  agent: Agent | null,
  maintenance: CliAction | undefined,
  problem: string | undefined,
  now = Date.now(),
): { is: State; text: string; more?: string } | null {
  const doing = maintenance ?? agent?.maintenance
  const version = agent?.version ? `Version ${agent.version}. ` : ''
  if (doing === 'update') {
    const text = `${version}Updating… New turns wait for it and start on the new version. No restart is needed.`
    return { is: 'works', text }
  }
  if (doing === 'install')
    return { is: 'works', text: 'Installing…', more: 'It can take a few minutes, and nothing waits for it.' }
  if (problem) return { is: 'failed', text: problem }
  const update = agent?.update
  if (!update) return null
  if (update.state === 'failed') {
    return { is: 'failed', text: `Update failed. ${update.said ?? 'The installer stopped before finishing.'}` }
  }
  if (update.state === 'waiting') {
    const agents =
      update.turns === 1 ? 'its agent has finished its turn' : `its ${update.turns} agents have finished their turn`
    // Nothing of it works any more: the engine begins within a moment. Else something short runs it, of any agent.
    const soon = update.other ? 'in a moment, when a check, a review or a sign-in has ended' : 'in a moment'
    const when = update.turns > 0 ? `when ${agents}` : soon
    return {
      is: 'waits',
      text: `${version}Updates ${when}. New turns then start on the new version. No restart is needed.`,
    }
  }
  if (now - update.at > UPDATED_SHOWN_MS) return null
  const text = `${version}Up to date. New turns use this version, and what still runs keeps its own until it ends. No restart is needed.`
  return { is: 'done', text }
}
