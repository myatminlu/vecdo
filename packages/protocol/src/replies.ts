import type { Quote, TurnEvent } from './index.ts'

// What the apps and the engine both say of a message that another one replies to, see `Quote`.

/** Who wrote a message: the user, also what they said to Talk, or somebody in their place. */
export function writerOf(event: Extract<TurnEvent, { type: 'turn.started' | 'message.added' }>): Quote['who'] {
  if (event.type === 'turn.started') {
    if (event.byDecider) return 'decider'
    if (!event.byBot && !event.byTask && (event.byVecdo || event.automationId || event.followUp)) return 'vecdo'
  } else if (event.byVecdo) return 'vecdo'
  if (event.byVoice) return 'user'
  return event.byBot ? 'bot' : event.byTask ? 'task' : 'user'
}

/** Who said what is quoted, for the user. `agent`: what the agent of this chat is called. */
export function quotedWho({ who, task }: Pick<Quote, 'who' | 'task'>, agent = 'Agent'): string {
  if (who === 'agent') return task ?? agent
  const name = { user: 'You', bot: 'Vecdo Bot', decider: 'The Decider', task: 'Another task', vecdo: 'Vecdo' }[who]
  return task ? `${name}, in ${task}` : name
}

/** The words of a quote on a line or two, without the signs of Markdown, which a chat draws. */
export const quoteLine = (text: string): string =>
  text
    .replace(/^[ \t]*(?:```[^\n]*|(?:[-*_][ \t]*){3,}|\|?[ \t]*:?-{3,}[-:| \t]*)$/gm, '')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d{1,9}[.)])[ \t]+/gm, '')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/(\*\*|__|`+)(.+?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim()
