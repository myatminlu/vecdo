import { keptFolder, type Outgoing, outgoing, shownOf } from '../composer/chips.ts'
import type { Sending } from '../composer/drafts.ts'
import type { Member } from '../shell/lead.ts'
import { addressedIn } from './addressed.ts'
import type { Block } from './transcript.ts'

// What a chat shows of a message in the moment the user sends it, before the engine has it (`composer/sending.ts`). It
// looks as it does when it has come, which takes its place then. No React here, so that tests can check it.

type OfUser = Extract<Block, { type: 'user' }>

/** What the message has besides its words, as the chat shows it: its files and folders, and where its words name them. */
export const shownWith = ({ chips, files, folders }: Outgoing): Partial<OfUser> => ({
  ...(files.length > 0
    ? { attachments: files.map(({ id, name, mediaType, size }) => ({ id, name, mediaType, size })) }
    : {}),
  ...(folders.length > 0 ? { folders: folders.flatMap((path) => keptFolder(path) ?? []) } : {}),
  ...(chips.length > 0 ? { chips } : {}),
})

/** A message to the agent of the chat itself. */
function toItself({ id, text, reply, about, at }: Sending): OfUser {
  const message = outgoing(text)
  return {
    ...{ type: 'user', key: `sending:${id}`, id, text: message.words, about, at, added: { id, state: 'sending' } },
    ...(reply ? { quote: reply } : {}),
    ...shownWith(message),
  }
}

/** The messages on their way from the composer of a chat, those to a task of it as its other lines. */
export const sendingBlocks = (sending: readonly Sending[], members: Member[] = []): Block[] =>
  sending.map((message): Block => {
    const member = members.find(({ task }) => task.chat.id === message.to)
    if (!member) return toItself(message)
    const { id, text, reply, at } = message
    const { words, chips } = outgoing(text)
    const shown = shownOf(words, chips)
    const line = {
      ...{ at, seq: 0, member: member.number, title: member.task.chat.title, chatId: member.task.chat.id },
      ...{ kind: 'to' as const, text: addressedIn(shown, members)?.rest ?? shown, by: 'user' as const, sending: true },
      ...(reply ? { quote: reply } : {}),
    }
    return { type: 'member', key: `sending:${id}`, line }
  })
