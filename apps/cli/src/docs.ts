import type { EngineClient } from '@vecdo/client'
import {
  type Chat,
  DOCS_ANSWERS,
  DOCS_SETTINGS,
  type DocsAnswer,
  type DocsOffer,
  docsQuestion,
  type Project,
} from '@vecdo/protocol'

// The documents that finished work leaves behind (packages/protocol/src/docs.ts), in the terminal: the question that the
// app has as a line under the last answer, how it is answered here, and the setting of a project.

/** What is offered in a task now, `null` when nothing is. */
export async function offeredDocs(client: EngineClient, chat: Pick<Chat, 'id' | 'workspaceId'>) {
  const chats = await client.request('chat.list', { workspaceId: chat.workspaceId })
  return chats.find(({ id }) => id === chat.id)?.docs ?? null
}

/** The question first, then what would go in and how it is answered. `how`: what stands before the answer. */
export function describeOffer({ files, what }: DocsOffer, how: string): string[] {
  const always = `Or "always": without asking in this project from now on`
  return [docsQuestion({ files }), ...(what ? [what] : []), `Answer with: ${how} yes, or no. ${always}`]
}

/** What there is to say after an answer, besides what the agent does then, which the chat shows. */
export function answeredDocs(answer: DocsAnswer): string | null {
  if (answer === 'no') return `${DOCS_ANSWERS.no.means}.`
  return answer === 'always' ? `${DOCS_SETTINGS.always.means} Change it: vecdo docs ask` : null
}

/** Whether the documents of a project are brought up to date with its work, and how that is changed. */
export function describeDocs({ name, docs = 'ask' }: Pick<Project, 'name' | 'docs'>): string[] {
  const { name: is, means } = DOCS_SETTINGS[docs]
  return [`Documents of ${name}: ${is}`, means, 'Change it: vecdo docs ask, vecdo docs always, or vecdo docs never']
}
