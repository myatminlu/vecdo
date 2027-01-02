import type { EngineClient } from '@vecdo/client'
import type { Reference, Skill } from '@vecdo/protocol'
import { useMemo, useRef } from 'react'
import type { Chip } from './chips.ts'
import { atRows, type Suggestion, slashRows, type Typed } from './mentions.ts'

/** What the composer asks for the rows of "/" and "@". */
export interface Mentions {
  rows: (typed: Typed) => Promise<Suggestion[]>
  /** The same at once, when nothing has to be asked for. */
  now?: (typed: Typed) => Suggestion[]
  /** The names after "@" can have spaces. */
  spaces?: boolean
  /**
   * What was picked goes along by its id, see `Reference`: its chip as it is called now, or `null` when it is gone.
   * Without it such a chip, pasted from the chat of Vecdo Bot, becomes its words.
   */
  find?: (ref: Reference) => Extract<Chip, { k: 'ref' }> | null
}

/** How long the skills and MCP servers are kept before they are asked for again. */
const KEEP_MS = 30_000

/**
 * The rows of "/" and "@" for a message of a project: its skills that are on, its MCP servers, and the files and folders
 * of the task, or of the folder of the project before it has a task.
 */
export function useMentions(
  client: EngineClient,
  projectId: string | null,
  workspaceId: string | null,
  skillsOff: string[] = [],
): Mentions {
  const kept = useRef<{ at: number; key: string; skills: Promise<Skill[]>; servers: Promise<string[]> } | null>(null)
  const off = skillsOff.join('\n')
  return useMemo(() => {
    const lists = () => {
      const key = projectId ?? ''
      if (!kept.current || kept.current.key !== key || Date.now() - kept.current.at > KEEP_MS) {
        kept.current = {
          at: Date.now(),
          key,
          skills: client.request('skill.list', projectId ? { projectId } : {}).catch(() => []),
          servers: client
            .request('mcp.list', {})
            .then((servers) => servers.map(({ name }) => name))
            .catch(() => []),
        }
      }
      return kept.current
    }
    return {
      rows: async ({ sign, words }) => {
        const { skills, servers } = lists()
        if (sign === '/') {
          const hidden = new Set(off.split('\n'))
          return slashRows(
            (await skills).filter(({ name }) => !hidden.has(name)),
            words,
          )
        }
        const found = projectId
          ? await client
              .request('files.find', { projectId, ...(workspaceId ? { workspaceId } : {}), query: words.slice(0, 200) })
              .catch(() => [])
          : []
        return atRows(await servers, found, words)
      },
    }
  }, [client, projectId, workspaceId, off])
}
