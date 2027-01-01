import {
  type Account,
  type BotSettings,
  botEfforts,
  type Chat,
  EFFORT_NAMES,
  FAMILY_NAMES,
  isBotModel,
  loginChanged,
  type Settings,
  type VecdoBot,
} from '@vecdo/protocol'
import type { Picker } from '../composer/Composer.tsx'
import type { Choice, ModelChoice } from '../composer/choice.ts'
import type { Why } from '../composer/ModelMenu.tsx'

// With what Vecdo Bot itself works, as the user chooses it in its composer, beside its chat and in its settings, which
// are one choice (`BotSettings.worksOn`). The menu is that of every chat, as the owner asked on 2026-12-28, but only what the
// engine would take can be chosen in it: a ticked account of Claude and an Opus of it, never a key. The rest is greyed
// there and says why.

/** The accounts that it can work on itself, each with the models and efforts that it can work with. */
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

/** Why it cannot work on an account that is not one of `botAccounts`. `null`: its row says it, like "Not signed in". */
export function notAccount(account: Account, ticked: readonly string[]): Why | null {
  if (account.kind === 'key')
    return {
      short: 'Never an API key',
      long: 'Vecdo Bot itself never works on an API key. Its tasks can use one that you tick in Settings › Vecdo Bot.',
    }
  if (account.family !== 'claude') return onlyClaude(account.family)
  if (!account.info?.signedIn || loginChanged(account)) return null
  if (!ticked.includes(account.id))
    return {
      short: 'Not ticked for the bot',
      long: 'Tick it in Settings › Vecdo Bot, and the bot and its tasks may use it.',
    }
  return { short: 'Has no Opus', long: 'Vecdo Bot itself works only with an Opus for now, and this account has none.' }
}

/** Why it cannot work with a model that none of `botAccounts` runs. */
export function notModel({ family, model }: Pick<ModelChoice, 'family' | 'model'>): Why {
  if (family !== 'claude') return onlyClaude(family)
  return isBotModel(model)
    ? { short: 'On no ticked account', long: 'No account that is ticked in Settings › Vecdo Bot runs this model.' }
    : { short: 'Opus only', long: 'Vecdo Bot itself works only with an Opus for now. Its tasks can use this model.' }
}

const onlyClaude = (family: Account['family']): Why => ({
  short: 'Claude only',
  long: `Vecdo Bot itself works only with Claude for now. Its tasks can use ${FAMILY_NAMES[family]}.`,
})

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
  // The account that the user chose is not offered now, like when they took its tick away.
  if (own.worksOn && own.worksOn.accountId !== account.id)
    return { who: 'Your choice cannot be used', how: `${account.label} meanwhile · ${how}` }
  return own.worksOn ? { who: account.label, how } : { who: 'Vecdo chooses', how: `${account.label} now · ${how}` }
}

/**
 * The picker of its composer, of what stands beside its chat and of its settings. It shows the default, also while that
 * cannot be used. `ways`: the order of the models, which is one with that of the chats, and the ways to more accounts.
 */
export function botPicker(
  { bot, accounts, settings }: { bot: VecdoBot; accounts: Account[]; settings: Settings },
  onWorksOn: (worksOn: NonNullable<BotSettings['worksOn']> | null) => void,
  { onTick, ...ways }: Pick<Picker, 'onOrder' | 'onAddAccount'> & { onTick?: () => void } = {},
): Picker & Required<Pick<Picker, 'own'>> {
  const own = settings.vecdoBot
  const ticked = own?.logins ?? []
  const offered = botAccounts(accounts, ticked)
  const chosen = offered.find(({ id }) => id === own?.worksOn?.accountId)
  const choice =
    chosen && own?.worksOn
      ? { account: chosen, model: own.worksOn.model, effort: own.worksOn.effort }
      : botChoice(bot, offered)
  return {
    ...{ accounts, choice },
    // What the chats used last says nothing about the bot.
    settings: { ...settings, lastUsed: {} },
    onChoose: ({ account, model, effort }) => onWorksOn({ accountId: account.id, model, effort }),
    ...ways,
    own: {
      label: 'Bot itself',
      note: [
        'The default of Vecdo Bot itself, from its next turn on: the same here, beside its chat and in its settings.',
        'It works only with an Opus of Claude for now, its tasks with all that you tick.',
        'Name an account for its tasks with @ in your message.',
        bot.instead,
      ]
        .filter(Boolean)
        .join(' '),
      ...{ offered, notModel },
      notAccount: (account) => notAccount(account, ticked),
      only: { family: 'claude', why: 'Vecdo Bot itself works only with Claude for now' },
      automatic: { chosen: !own?.worksOn, detail: 'Most left', onPick: () => onWorksOn(null) },
      onTick,
    },
  }
}
