import {
  type Account,
  type BotSettings,
  botEfforts,
  type Chat,
  EFFORT_NAMES,
  isBotModel,
  type Settings,
  type VecdoBot,
} from '@vecdo/protocol'
import type { Picker } from '../composer/Composer.tsx'
import type { Choice } from '../composer/choice.ts'

// With what Vecdo Bot itself works, as the user chooses it in its composer, on its board and in its settings, which are
// one choice (`BotSettings.worksOn`). Only what the engine would take: a ticked login of Claude and an Opus of it, never
// a key.

/** The logins that it can work on itself, each with the models and efforts that it can work with. */
export function botAccounts(accounts: readonly Account[], ticked: readonly string[]): Account[] {
  return accounts.flatMap((account) => {
    const { id, family, kind, info, removedAt } = account
    if (family !== 'claude' || kind !== 'login' || removedAt !== null || !info?.signedIn || !ticked.includes(id))
      return []
    const models = info.models
      .filter(isBotModel)
      .map((model) => ({ ...model, efforts: botEfforts(model), defaultEffort: null }))
    return models.length > 0 ? [{ ...account, info: { ...info, models } }] : []
  })
}

/** With what it answers the next message of the user. `null`: it cannot. */
export function botChoice(bot: VecdoBot, accounts: readonly Account[]): Choice | null {
  const next = bot.next ?? (bot.worksOn && { ...bot.worksOn, effort: null })
  const account = accounts.find(({ id }) => id === next?.accountId)
  return next && account ? { account, model: next.model, effort: next.effort } : null
}

/** What the user has to know about the choice now: that it works on something else, and that a turn goes on as it is. */
export function choiceNotes(
  bot: VecdoBot,
  chats: readonly Pick<Chat, 'id' | 'lastTurn'>[],
  accounts: readonly Account[],
): string[] {
  const last = chats.find(({ id }) => id === bot.chatId)?.lastTurn
  const { next } = bot
  const other =
    last?.status === 'running' &&
    next &&
    (last.accountId !== next.accountId || last.model !== next.model || last.effort !== next.effort)
  const label = accounts.find(({ id }) => id === last?.accountId)?.label ?? 'its account'
  return [
    bot.instead ?? '',
    other ? `It finishes what it does now as it began, on ${label}. Your choice counts from its next turn.` : '',
  ].filter(Boolean)
}

/** The default in words: the account that the user chose or that Vecdo chooses, and the model with the effort. */
export function choiceWords(own: Pick<BotSettings, 'worksOn'>, choice: Choice | null): { who: string; how: string } {
  if (!choice) return { who: own.worksOn ? 'Not available now' : 'Vecdo chooses', how: 'An Opus of Claude' }
  const { account, model, effort } = choice
  const name = account.info?.models.find(({ id }) => id === model)?.name ?? model
  const how = `${name} · ${effort ? EFFORT_NAMES[effort] : 'Automatic effort'}`
  // The login that the user chose is not offered now, like when they took its tick away.
  if (own.worksOn && own.worksOn.accountId !== account.id)
    return { who: 'Your choice cannot be used', how: `${account.label} meanwhile · ${how}` }
  return own.worksOn ? { who: account.label, how } : { who: 'Vecdo chooses', how: `${account.label} now · ${how}` }
}

/** The picker of its composer, its board and its settings. It shows the default, also while that cannot be used. */
export function botPicker(
  { bot, accounts, settings }: { bot: VecdoBot; accounts: readonly Account[]; settings: Settings },
  onWorksOn: (worksOn: NonNullable<BotSettings['worksOn']> | null) => void,
): Picker {
  const own = settings.vecdoBot
  const offered = botAccounts(accounts, own?.logins ?? [])
  const chosen = offered.find(({ id }) => id === own?.worksOn?.accountId)
  const choice =
    chosen && own?.worksOn
      ? { account: chosen, model: own.worksOn.model, effort: own.worksOn.effort }
      : botChoice(bot, offered)
  return {
    accounts: offered,
    // Its own few models, not the menu that the user made for chats.
    settings: { ...settings, menuModels: [], modelOrder: [], lastUsed: {} },
    choice,
    onChoose: ({ account, model, effort }) => onWorksOn({ accountId: account.id, model, effort }),
    own: {
      label: 'Bot itself',
      note: [
        'The default of Vecdo Bot itself, from its next turn on: the same here, on its board and in its settings.',
        'Name an account for its tasks with @ in your message.',
        bot.instead,
      ]
        .filter(Boolean)
        .join(' '),
      automatic: { chosen: !own?.worksOn, detail: 'Most left', onPick: () => onWorksOn(null) },
    },
  }
}
