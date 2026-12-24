import type { Turn, TurnEvent } from '@vecdo/protocol'
import type { Store } from './store.ts'
import { BotRefused } from './vecdo-bot.ts'
import { saysSomething } from './vecdo-bot-board.ts'

// What the user wrote themselves in a turn of Vecdo Bot. Only that brings a card up (`cards.ts`, `ask_to_lead` and
// `ask_to_borrow`), so that no task, no page and no wake-up shows one by itself.

type Written = Extract<TurnEvent, { type: 'turn.started' | 'message.added' }>

/** Whether these are words that the user wrote now, not Vecdo, a task, an automation or a follow-up. */
export function isOwners(event: TurnEvent): event is Written {
  if (event.type === 'message.added') return !event.byTask && !event.byBot && !event.byCorrection
  if (event.type !== 'turn.started') return false
  const { byVecdo, byDecider, byTask, byBot, byCorrection, automationId, followUp, woke } = event
  return !(byVecdo || byDecider || byTask || byBot || byCorrection || automationId || followUp || woke)
}

/** All that the user wrote themselves in a turn, and the paths of the folders that they put into it. */
export function ownersWords(events: readonly TurnEvent[]): { words: string; folders: string[] } {
  const own = events.filter(isOwners)
  return {
    words: own.map(({ text }) => text).join('\n\n'),
    folders: own.flatMap(({ folders = [] }) => folders.map(({ path }) => path)),
  }
}

/** Throws without words of the user in this turn, or when they have a card like this for their last words already. */
export function afterOwner(
  store: Pick<Store, 'readTurn'>,
  turn: Pick<Turn, 'id'>,
  isCard: (event: TurnEvent) => boolean,
): void {
  const events = store.readTurn(turn.id)
  const last = events.findLastIndex(isOwners)
  if (last < 0) {
    throw new BotRefused('The owner wrote nothing in this turn, so there is nothing to ask them for. Tell them why.')
  }
  if (events.slice(last).some(isCard))
    throw new BotRefused('You showed them a card for this already. Wait for what they do with it.')
}

/** The turn before this one that the user means with words like "yes, do that": the last in which one of the two spoke. */
export function answeredTurn(
  store: Pick<Store, 'getChat' | 'listTurns' | 'readTurn'>,
  turn: Pick<Turn, 'id' | 'chatId'>,
): Turn | undefined {
  const turns = store.listTurns(store.getChat(turn.chatId).workspaceId).filter(({ chatId }) => chatId === turn.chatId)
  return turns
    .slice(
      0,
      turns.findIndex(({ id }) => id === turn.id),
    )
    .findLast(({ id, result }) => saysSomething(result) || store.readTurn(id).some(isOwners))
}
