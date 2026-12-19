import type { EngineClient } from '@vecdo/client'
import type { Agent, Family, Settings } from '@vecdo/protocol'
import { useEffect, useState } from 'react'

export type CliAction = 'install' | 'update'
type CliFamily = Exclude<Family, 'echo'>

const REFRESH_MS = 15_000
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function useCliPrograms(client: EngineClient, paths: Settings['cliPaths'] | undefined) {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [maintenance, setMaintenance] = useState<Partial<Record<Family, CliAction>>>({})
  const [cliProblems, setCliProblems] = useState<Partial<Record<Family, string>>>({})
  const [reload, setReload] = useState(0)
  const cliPaths = JSON.stringify(paths ?? {})

  // The path values and completed actions trigger a fresh scan. The timer catches background updates.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cliPaths and reload are scan invalidation keys
  useEffect(() => {
    let gone = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const found = await client.request('agent.list', { programsOnly: true })
        if (gone) return
        setAgents(found)
        setProblem(null)
      } catch (error) {
        if (!gone) setProblem(messageOf(error))
      } finally {
        if (!gone) timer = setTimeout(() => void refresh(), REFRESH_MS)
      }
    }
    void refresh()
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [client, cliPaths, reload])

  const maintain = async (family: CliFamily, action: CliAction) => {
    setMaintenance((now) => ({ ...now, [family]: action }))
    setCliProblems((now) => ({ ...now, [family]: undefined }))
    try {
      const { ok, output, help } = await client.request('agent.install', { what: family, update: action === 'update' })
      if (!ok) {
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
  return { agents, problem, maintenance, cliProblems, maintain }
}
