import type { EngineClient } from '@vecdo/client'
import { AGENT_NAMES, type Params, type Result } from '@vecdo/protocol'
import { useWindowList, WindowList } from '../state/window-list.ts'

// What this window installs now, like an agent whose installer goes on after the setup was left.

type What = Params<'agent.install'>['what']

const installs = new WindowList<{ readonly what: What }>()

/** Installs an agent, or git, for the first time. An installer that runs already is waited for by the engine. */
export async function runInstall(client: EngineClient, what: What): Promise<Result<'agent.install'>> {
  const one = { what }
  installs.add(client, one)
  try {
    return await client.request('agent.install', { what })
  } finally {
    installs.remove(client, (each) => each === one)
  }
}

/** Their names, each once. */
export const useInstalls = (client: EngineClient): string[] => [
  ...new Set(useWindowList(installs, client).map(({ what }) => (what === 'git' ? 'Git' : AGENT_NAMES[what]))),
]
