// How an agent names a task in what the user reads, as the owner asked on 2027-01-01: a link of Markdown to the id of its
// chat, like [Prices](vecdo:task/240e1a2b). The id says which task it is, because two can have the same name and a name can
// change. An app draws the name so that a press opens the task, and only where the engine has exactly one with this id.
// Everywhere else, like in a notification, only the name is read.

/** What such a link leads to, before the id. */
const TASK = 'vecdo:task/'
/** An id, or as much of its beginning as Vecdo Bot reads on its board. */
const ID = /^[a-z0-9][a-z0-9-]{7,63}$/
const LINK = /\[([^\]\n]*)\]\(vecdo:task\/([^()\s]*)\)/gi

/** The id, or its beginning, of the task that the target of a link names. `null`: it leads to something else. */
export function taskIdOf(target: string): string | null {
  if (!target.toLowerCase().startsWith(TASK)) return null
  const id = target.slice(TASK.length).toLowerCase()
  return ID.test(id) ? id : null
}

/** A name as a link to its task. */
export const taskLink = (name: string, id: string): string => `[${name}](${TASK}${id})`

/** A text in its parts: words, and the names that are links to tasks. */
export function taskParts(text: string): { text: string; task?: string }[] {
  const parts: { text: string; task?: string }[] = []
  let at = 0
  for (const match of text.matchAll(LINK)) {
    const [whole, name = '', target = ''] = match
    if (match.index > at) parts.push({ text: text.slice(at, match.index) })
    const task = taskIdOf(`${TASK}${target}`)
    parts.push(task ? { text: name, task } : { text: name })
    at = match.index + whole.length
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}

/** A text with the names of tasks and without where their links lead, for whoever reads it where nothing opens. */
export const withoutTaskLinks = (text: string): string => text.replace(LINK, '$1')
