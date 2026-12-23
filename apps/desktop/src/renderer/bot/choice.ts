import { type Account, type BotSettings, botEfforts, isBotModel, type Settings, type VecdoBot } from '@vecdo/protocol'
import type { Picker } from '../composer/Composer.tsx'
import type { Choice } from '../composer/choice.ts'

// With what Vecdo Bot itself works, as the user chooses it in its composer and in its settings, which are one choice
// (`BotSettings.worksOn`). Only what the engine would take: a ticked login of Claude and an Opus of it, never a key.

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

/** That what the user chose cannot be used now, so that it works on another login meanwhile. */
export function choiceHeld(own: Pick<BotSettings, 'worksOn'>, choice: Choice | null, accounts: readonly Account[]) {
  if (!own.worksOn || own.worksOn.accountId === choice?.account.id) return null
  const label = accounts.find(({ id }) => id === own.worksOn?.accountId)?.label ?? 'The login you chose'
  return `${label} cannot be used now, so it works on another login until it can.`
}

/** The picker of its composer and of its settings. */
export function botPicker(
  { bot, accounts, settings }: { bot: VecdoBot; accounts: readonly Account[]; settings: Settings },
  onWorksOn: (worksOn: NonNullable<BotSettings['worksOn']> | null) => void,
): Picker {
  const own = settings.vecdoBot
  const offered = botAccounts(accounts, own?.logins ?? [])
  const choice = botChoice(bot, offered)
  const held = choiceHeld(own ?? {}, choice, accounts)
  return {
    accounts: offered,
    // Its own few models, not the menu that the user made for chats.
    settings: { ...settings, menuModels: [], modelOrder: [], lastUsed: {} },
    choice,
    onChoose: ({ account, model, effort }) => onWorksOn({ accountId: account.id, model, effort }),
    own: {
      label: 'Bot itself',
      note: ['For Vecdo Bot itself. Name an account for its tasks with @ in your message.', held]
        .filter(Boolean)
        .join(' '),
      automatic: { chosen: !own?.worksOn, detail: 'Most left', onPick: () => onWorksOn(null) },
    },
  }
}
