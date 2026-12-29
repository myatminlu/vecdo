import type { Turn } from '@vecdo/protocol'
import type { ProjectServices } from './project-services.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'

// The tool `open_docker` of the agent of a task and of Vecdo Bot, as the owner asked on 2026-12-29: Vecdo opens Docker
// and starts the stopped containers of a project itself (project-services.ts). An agent only says why. It names no app,
// no container and no command, and gets nothing of Docker that it did not have before: it reaches a service by its port.

/** How long the reason of an agent may be in the chat and the log, where it stands in quotes. */
const WHY_LETTERS = 200
/** How often it looks whether the turn still runs. */
const LOOK_MS = 1_000

const UNCHANGED = 'What your own commands may do with Docker stays as it was.'
const BY_PORT = 'Reach these services by their ports.'
const GO_ON =
  'Go on with what does not need it, or make what is missing the way the project does, where your own commands may use Docker. Change no code for it, and say in your answer what was not tested because of it.'

/** What an agent said that it needs it for, as its words. */
export const inItsWords = (why: string): string => `"${inLine(why, WHY_LETTERS).replaceAll('"', "'")}"`

/** Brings up Docker, and the services of the project, for a turn that asked for it, as long as that turn runs. */
export async function openDocker(
  services: Pick<ProjectServices, 'bringUp'> | null,
  store: Pick<Store, 'findTurn' | 'append'>,
  asked: {
    turn: Turn
    /** `null`: only Docker itself. */
    project: string | null
    task: string | null
    /** Like `the project "Shop"`, for a chat that is not of this project. */
    called?: string
    /** For the chat and the log, after "because". */
    why: string
    /** The user asked for it themselves just now, in their own words. */
    byUser: boolean
  },
): Promise<string> {
  if (!services) return 'This Vecdo opens no Docker.'
  const { turn, project, task, called, why, byUser } = asked
  const isOver = () => store.findTurn(turn.id)?.status !== 'running'
  const stop = new AbortController()
  // Nobody waits any longer once the turn is over, also when it was stopped.
  const looks = setInterval(() => isOver() && stop.abort(), LOOK_MS)
  try {
    const { ok, text } = await services.bringUp({
      ...{ turn, project: project ?? '', task, ports: null, onlyDocker: project === null, why },
      ...{ asked: byUser, signal: stop.signal, over: isOver, ...(called ? { called } : {}) },
      tell: (said, needsYou) => {
        if (!isOver()) store.append(turn, { type: 'notice', text: said, ...(needsYou ? { needsYou } : {}) })
      },
    })
    if (ok) return [text, project !== null && BY_PORT, UNCHANGED].filter(Boolean).join(' ')
    return `Not all of it is there. As Vecdo says it to the user: ${text}\n${GO_ON}`
  } finally {
    clearInterval(looks)
  }
}

const NAMES = /docker|orbstack|rancher|container|ဒေါ့?ကာ/i
const OPENS = /\b(?:re)?(?:open|start|run|launch)|\bturn(?:ed)? on\b|ဖွင့်|စတင်|စပေး/i
const NOT = /\b(?:not|never|no|without)\b|n['’]t\b|မဖွင့်|မစ|မ\S*(?:နဲ့|နှင့်)|မလို/i

/**
 * Whether the user asks for Docker themselves in these words: a sentence that names it and says to open it, and nothing
 * that says not to. Then it opens also when they had closed it before, which is all that this decides.
 */
export const asksForDocker = (words: string): boolean =>
  words.split(/[.!?။၊\n]+/).some((said) => NAMES.test(said) && OPENS.test(said) && !NOT.test(said))
