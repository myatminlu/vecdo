import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  BOT_DEFAULTS,
  type BotSettings,
  FAMILY_NAMES,
  isPaused,
  isUsedUp,
  looksAround,
  type Params,
  type Settings,
} from '@vecdo/protocol'
import { useContext, useEffect, useRef, useState } from 'react'
import { BudgetField } from '../accounts/BudgetField.tsx'
import { keyState, mostWith, usedUpWords } from '../accounts/plan.ts'
import { botPicker, choiceNotes } from '../bot/choice.ts'
import { useHanded } from '../bot/Everything.tsx'
import { Everything } from '../bot/everything.ts'
import { MemoryPane } from '../bot/memory/MemoryPane.tsx'
import { beginsAnew } from '../bot/memory/steps.ts'
import {
  agentsAt,
  agentsWords,
  botLogins,
  haltedWords,
  loginDetail,
  mayDo,
  problemHere,
  typedNumber,
} from '../bot/plan.ts'
import { openSetUp } from '../bot/setting-up.ts'
import { SET_UP } from '../bot/setup.ts'
import { WorksOn } from '../bot/WorksOn.tsx'
import { Connecting } from '../composer/ConnectAccount.tsx'
import { AccountTile, Button, CheckBox, PauseMark, Tile, Toggle, WarnMark } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { showLater } from '../task/replies.ts'
import { BotEverything } from './BotEverything.tsx'
import { BotLearned } from './BotLearned.tsx'
import page from './page.module.css'
import { FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import { useTicks } from './useTicks.ts'
import styles from './VecdoBotPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Settings / Vecdo Bot, as the owner chose on 2026-12-19: whether it is on and answers for the user, what it may do, the
 * accounts that it and its tasks may use, the API keys that its tasks may use as far as their budget, its brakes, and the one
 * button that stops all of it. Only the user changes what is here, or the bot with full permission when their own words of
 * that turn ask for it (in-their-place.ts in the engine), but never the keys. What it remembers opens in the place of this
 * page, as beside its chat (bot/memory/MemoryPane.tsx).
 *
 * It is turned on in its setup (bot/SetUp.tsx), as the owner chose on 2026-12-31, and here only off. Who never had it on
 * finds just that button and what it may do: the rest is about a bot that is there.
 */
export function VecdoBotPage({
  state,
  data,
  settings,
  atMemory,
  busy,
  onMemory,
  onOpen,
  onStop,
  onResume,
}: {
  state: EngineState
  data: EngineData
  settings: Settings
  /** What it remembers shows in the place of the page. */
  atMemory: boolean
  /** A stop or a resume is on its way. */
  busy: boolean
  /** Shows that, or the page again. */
  onMemory: (opens: boolean) => void
  onOpen: () => void
  onStop: () => void
  onResume: () => void
}) {
  const { client } = state
  const { bot } = data
  const own = settings.vecdoBot ?? BOT_DEFAULTS
  const [problem, setProblem] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)
  const connecting = useContext(Connecting)
  /** Only what changes: the engine keeps the rest as it is. */
  const set = async (changes: Params<'settings.set'>) => {
    setProblem(null)
    await client.request('settings.set', changes).catch((error: unknown) => setProblem(messageOf(error)))
  }
  const change = (changes: Partial<Omit<BotSettings, 'on'>>) => set({ vecdoBot: changes })
  const { ids: ticks, tick } = useTicks(own.logins, (logins) => change({ logins }))
  const { ids: keyTicks, tick: tickKey } = useTicks(own.keys ?? [], (keys) => change({ keys }))
  /** The key whose budget the user sets right in its row. */
  const [budgeting, setBudgeting] = useState<string | null>(null)
  const here = useContext(Everything)
  /** What opened its memory gets the keys back after it, unless the user pressed something else, like in the sidebar. */
  const toMemory = useRef<HTMLButtonElement>(null)
  const wasAtMemory = useRef(atMemory)
  useEffect(() => {
    if (!atMemory && wasAtMemory.current && document.activeElement === document.body) toMemory.current?.focus()
    wasAtMemory.current = atMemory
  }, [atMemory])
  /** Everything is handed over, so nothing asks the user now, unless the bot is stopped or all is paused (`asks`). */
  const unasked = useHanded(here).handed !== null
  const asks = here?.asks ?? null

  if (!bot)
    return (
      <div className={page.page}>
        <div className={page.content}>
          <h1 className={page.title}>Vecdo Bot</h1>
          <p className={page.intro}>The engine of Vecdo is older than this window and does not know Vecdo Bot yet.</p>
        </div>
      </div>
    )

  if (atMemory && bot.notes)
    return (
      <MemoryPane
        client={client}
        bot={bot}
        where="settings"
        up="Vecdo Bot"
        onClose={() => onMemory(false)}
        onShow={({ chatId, seq, at }) => {
          onOpen()
          showLater({ chatId, seq, at })
        }}
      />
    )

  const turnOff = () => {
    setProblem(null)
    setSwitching(true)
    // The ids are for the chat that the first time on makes, so here they stand for nothing.
    const ids = { projectId: crypto.randomUUID(), workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID() }
    client
      .request('bot.switch', { on: false, ...ids })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setSwitching(false))
  }
  /** Ends what the user lent it of a login, before its limit resets. */
  const takeBack = (accountId: string) => {
    setProblem(null)
    client.request('bot.lend', { accountId, until: null }).catch((error: unknown) => setProblem(messageOf(error)))
  }
  const chosen = { bot, accounts: data.accounts, chats: data.chats, settings }
  const picker = botPicker(chosen, (worksOn) => void change({ worksOn }), {
    onOrder: (order, chosen) => void set(chosen ? { menuModels: order } : { modelOrder: order }),
    ...(connecting ? { onAddAccount: () => connecting.openAccounts(true) } : {}),
  })
  const logins = botLogins(data.accounts, ticks)
  const ticked = logins.filter(({ id }) => ticks.includes(id)).length
  // An engine from before the owner let its tasks use them has no keys on its board. In the settings there are none either
  // where nobody ticked one yet, so those say nothing about the engine.
  const keys = bot.board.keys === undefined ? [] : data.accounts.filter(({ kind }) => kind === 'key')
  const tickedKeys = keys.filter(({ id }) => keyTicks.includes(id)).length
  const most = mostWith(keys, keyTicks)
  const hindered = problemHere(bot, data.accounts, ticks)
  const { brakes } = bot.board
  const agentsNow = agentsWords(agentsAt(brakes.agents, data.chats), brakes.agents)
  /** Whether it answers, or would once it is on. While everything is handed over it does, whatever this says. */
  const answers = unasked || (own.answers ?? !bot.on)
  const full = settings.fullPermission === true
  const halted = bot.on && bot.halted ? haltedWords(bot.halted, unasked && !asks) : null

  const intro = (
    <>
      <h1 className={page.title}>Vecdo Bot</h1>
      <p className={page.intro}>
        One chat that starts, watches and answers your tasks in every project.{' '}
        {full
          ? 'Only you change what is on this page, here or in your own words to the bot. It never does by itself.'
          : 'Only you change what is on this page: the bot cannot.'}
      </p>
      <div className={page.gap} />
    </>
  )
  const onOrOff = (
    <SettingsRow
      name="Vecdo Bot"
      wrap
      detail={
        bot.on
          ? 'On. Turned off, nothing wakes it, and its tasks work on as your own. Its chat and its notes stay.'
          : bot.chatId
            ? 'Off. Nothing wakes it, and its tasks work on as your own. Its chat and its notes stay.'
            : 'Off. Choose the accounts it may use, and turn it on.'
      }
      control={
        <span className={page.rowActions}>
          {bot.chatId && (
            <Button look="ghost" onClick={onOpen}>
              Open its chat
            </Button>
          )}
          {bot.on ? (
            <Toggle on label="Vecdo Bot" disabled={switching} onChange={turnOff} />
          ) : (
            <Button look="ember" onClick={openSetUp}>
              {SET_UP}
            </Button>
          )}
        </span>
      }
    />
  )
  const may = (
    <>
      <SettingsHeading
        title="What it may do"
        note={full ? 'With full permission' : answers ? 'In the tasks that it leads' : 'Only while it answers'}
      />
      <SettingsList label="What it may do">
        {mayDo({
          ...{ full, askBefore: settings.askBefore, projects: data.projects, fullAccess: settings.fullAccess },
        }).map(({ name, detail, how }) => (
          <SettingsRow key={name} name={name} wrap detail={detail} control={<FixedValue>{how}</FixedValue>} />
        ))}
      </SettingsList>
      <p className={page.note}>
        Vecdo tells from the command itself what it is, never from what an agent says of it.{' '}
        {full
          ? 'What a script hides it does not see. A project that you set to ask first still asks.'
          : 'What it cannot tell is yours.'}
      </p>
    </>
  )
  if (!bot.on && !bot.chatId)
    return (
      <div className={page.page}>
        <div className={page.content}>
          {intro}
          <SettingsList label="Vecdo Bot">{onOrOff}</SettingsList>
          <p className={page.note}>Its accounts, its default model and its limits are here once it is on.</p>
          {may}
        </div>
      </div>
    )

  return (
    <div className={page.page}>
      <div className={page.content}>
        {intro}
        <SettingsList label="Vecdo Bot">
          {onOrOff}
          {bot.notes && (
            <SettingsRow
              name="Memory"
              wrap
              detail="What it remembers, its todo list and its plans, one by one: you can change and forget each. What it alone shall go by you write there too."
              control={
                <Button
                  ref={toMemory}
                  look="secondary"
                  onClick={() => {
                    beginsAnew('settings')
                    onMemory(true)
                  }}
                >
                  Open its memory
                </Button>
              }
            />
          )}
          <SettingsRow
            name="Answers for you"
            wrap
            detail={
              unasked
                ? `${asks ?? (bot.halted || bot.problem ? 'It cannot answer now, so Vecdo itself answers what its tasks ask, or leaves it undone' : 'It answers while everything is handed over, and what it may not answer is left undone')}. Turned off, it answers nothing any more, and everything is yours again at once, but for what you handed over one by one.`
                : answers
                  ? 'What can be undone, and what you handed over, in the tasks that it leads. Each answer is marked “by the bot” and counts for nothing else. The rest comes to you, prepared. Turned off, it answers nothing any more, at once.'
                  : 'Off: every question of its tasks comes to you, and it may only suggest an answer.'
            }
            control={
              <Toggle on={answers} label="Vecdo Bot answers for you" onChange={(on) => void change({ answers: on })} />
            }
          />
          <SettingsRow
            name="Looks around by itself"
            wrap
            detail={
              looksAround(own)
                ? 'It looks for what was left open or unanswered, says when the same work would begin twice, and looks once more after a merge or a release. It goes on only with what you asked for, and tells you its own ideas. Vecdo looks without a model, and wakes it only when there is something new.'
                : 'Off: it hears only when a task of it finishes, asks, fails or stands still, and of what it waits for.'
            }
            control={
              <Toggle
                on={looksAround(own)}
                label="Vecdo Bot looks around by itself"
                onChange={(on) => void change({ looksAround: on })}
              />
            }
          />
          <BotEverything />
          <SettingsRow
            name="Works on"
            wrap
            detail={
              choiceNotes(bot, data.chats, data.allAccounts).join(' ') ||
              'The account, model and effort of Vecdo Bot itself. Your tasks keep their own accounts.'
            }
            control={<WorksOn own={own} picker={picker} />}
          />
        </SettingsList>
        {hindered && <p className={styles.hindered}>{hindered}</p>}
        {halted && (
          <div className={styles.halted} role="status">
            <p className={styles.haltedText}>
              <b>{halted.strong}.</b> {halted.rest}
            </p>
            <Button onClick={() => void change({ answers: true })}>Let it answer again</Button>
          </div>
        )}

        {may}

        {bot.learned && <BotLearned learned={bot.learned} />}

        <SettingsHeading title="Accounts it and its tasks may use" note={`${ticked} of ${logins.length} ticked`} />
        <SettingsList label="Accounts it may use">
          {logins.length === 0 && (
            <p className={styles.empty}>No account yet. Connect one of Claude in Settings › Accounts first.</p>
          )}
          {logins.map((account) => {
            const on = ticks.includes(account.id)
            return (
              <label key={account.id} className={styles.login} htmlFor={`bot-${account.id}`}>
                <Tile name={account.label} family={account.family} />
                <span className={styles.loginText}>
                  <span className={styles.loginName}>{account.label}</span>
                  <span className={styles.loginDetail}>
                    {FAMILY_NAMES[account.family]} · {loginDetail(account, bot, own.keep)}
                  </span>
                </span>
                {bot.board.logins.find(({ accountId }) => accountId === account.id)?.lentUntil && (
                  <Button look="ghost" onClick={() => takeBack(account.id)}>
                    Take back
                  </Button>
                )}
                <CheckBox
                  id={`bot-${account.id}`}
                  checked={on}
                  label={`Vecdo Bot may use ${account.label}`}
                  onChange={(now) => tick(account.id, now)}
                />
              </label>
            )
          })}
        </SettingsList>
        <p className={page.note}>
          Its tasks start only on these, and move only to these at a limit
          {bot.board.keys === undefined
            ? ', never on an API key.'
            : keys.length > 0
              ? '.'
              : '. An API key only when you add one in Settings › Accounts and tick it here.'}
        </p>

        {keys.length > 0 && (
          <>
            <SettingsHeading title="API keys its tasks may use" note={`${tickedKeys} of ${keys.length} ticked`} />
            <SettingsList label="API keys its tasks may use">
              {keys.map((account) => (
                <KeyRow
                  key={account.id}
                  account={account}
                  ticked={keyTicks.includes(account.id)}
                  client={client}
                  budgeting={budgeting === account.id}
                  onBudget={(open) => setBudgeting(open ? account.id : null)}
                  onTick={(now) => tickKey(account.id, now)}
                />
              ))}
              <SettingsRow
                name="Use an API key by itself when no account is left"
                wrap
                detail={
                  <span id="bot-keys-cost">
                    {tickedKeys === 0
                      ? 'Tick a key first.'
                      : most === null
                        ? 'Nothing is left of the ticked keys this month.'
                        : own.keysAtLimit
                          ? `It may cost up to ${most} more this month.`
                          : `Its tasks wait then. Turned on, it may cost up to ${most} more this month.`}
                  </span>
                }
                control={
                  <Toggle
                    on={own.keysAtLimit ?? false}
                    label="Use an API key by itself when no account is left"
                    about="bot-keys-cost"
                    disabled={tickedKeys === 0 && !own.keysAtLimit}
                    onChange={(keysAtLimit) => void change({ keysAtLimit })}
                  />
                }
              />
            </SettingsList>
            <p className={page.note}>
              A ticked account always comes first. A task gets a key only when you write so to the bot, or by the switch
              above. Only you tick keys.
            </p>
          </>
        )}

        <SettingsHeading title="Brakes" note="They hold it instead of a question each time" />
        <SettingsList label="Brakes">
          <SettingsRow
            name="Agents at once"
            wrap
            detail={
              own.agents === null
                ? `No number: each starts as soon as this computer has room for it. Now ${agentsNow}.`
                : `More wait in its todo list until one ends. One that only waits does not count, unless its tests or its build run. Now ${agentsNow}. Empty the field for no number.`
            }
            control={
              <NumberField
                label="Agents at once"
                value={own.agents}
                least={1}
                most={30}
                onSet={(agents) => change({ agents })}
                onNone={() => change({ agents: null })}
              />
            }
          />
          <SettingsRow
            name="Keep for you of every account"
            wrap
            detail="The bot and its tasks start nothing new on an account below this."
            control={
              <NumberField
                label="Percent kept for you"
                unit="%"
                value={own.keep}
                least={0}
                most={90}
                onSet={(keep) => change({ keep })}
              />
            }
          />
          <SettingsRow
            name="Tasks it starts a day"
            wrap
            detail={
              own.tasksADay === null
                ? `No number: as many as the work needs. Today ${brakes.tasks.used}.`
                : `Today ${brakes.tasks.used}. Empty the field for no number.`
            }
            control={
              <NumberField
                label="Tasks it starts a day"
                value={own.tasksADay}
                least={1}
                most={500}
                onSet={(tasksADay) => change({ tasksADay })}
                onNone={() => change({ tasksADay: null })}
              />
            }
          />
        </SettingsList>

        {bot.on && (
          <>
            <div className={page.gap} />
            <SettingsList label="Stop">
              <SettingsRow
                name={
                  bot.stopped ? 'The bot is stopped, with what it started' : 'Stop the bot and everything it started'
                }
                wrap
                detail={
                  bot.stopped
                    ? 'It goes on, and is told once what happened meanwhile.'
                    : 'Its tasks pause at a safe point. Nothing is lost.'
                }
                control={
                  <Button
                    look={bot.stopped ? 'primary' : 'danger'}
                    disabled={busy}
                    onClick={bot.stopped ? onResume : onStop}
                  >
                    {bot.stopped ? 'Resume' : 'Stop everything'}
                  </Button>
                }
              />
            </SettingsList>
          </>
        )}

        {problem && <p className={page.problem}>{problem}</p>}
      </div>
    </div>
  )
}

/**
 * An API key with a tick: how far it goes in dollars stands there always, because a tick lets agents spend them. One
 * without a budget cannot be ticked, and there, as for one that is used up, the budget is changed right in the row.
 */
export function KeyRow({
  account,
  ticked,
  client,
  budgeting,
  onBudget,
  onTick,
}: {
  account: Account
  ticked: boolean
  client: Pick<EngineClient, 'request'>
  budgeting: boolean
  onBudget: (open: boolean) => void
  onTick: (ticked: boolean) => void
}) {
  const row = useRef<HTMLDivElement>(null)
  const { text, low } = keyState(account)
  const none = account.budget === null
  const does = none ? 'Set a budget' : 'Change the budget'
  const id = `bot-key-${account.id}`
  return (
    <div ref={row}>
      <label className={styles.login} htmlFor={id}>
        <AccountTile account={account} />
        <span className={styles.loginText}>
          <span className={styles.loginName}>{account.label}</span>
          <span id={`${id}-left`} className={styles.keyDetail}>
            <span className={styles.loginDetail} data-low={low || undefined}>
              {FAMILY_NAMES[account.family]} API · {text}
            </span>
            {isUsedUp(account) && <WarnMark words={usedUpWords()} />}
            {isPaused(account) && <PauseMark />}
          </span>
        </span>
        {(none || isUsedUp(account)) && !budgeting && (
          <Button look="ghost" data-budget aria-label={`${does} for ${account.label}`} onClick={() => onBudget(true)}>
            {does}
          </Button>
        )}
        <CheckBox
          id={id}
          checked={ticked}
          disabled={none && !ticked}
          title={none && !ticked ? 'Set a budget first' : undefined}
          label={`Tasks of Vecdo Bot may use the API key ${account.label}`}
          about={`${id}-left`}
          onChange={onTick}
        />
      </label>
      {budgeting && (
        <div className={styles.budgeting}>
          <BudgetField
            client={client}
            account={account}
            onClose={() => {
              onBudget(false)
              // Where the keys go on: the button again, or the tick, which a budget has just made possible.
              requestAnimationFrame(() =>
                row.current?.querySelector<HTMLElement>('[data-budget], input[type="checkbox"]')?.focus(),
              )
            }}
          />
        </div>
      )}
    </div>
  )
}

/**
 * A number that the user types. It counts once the field is left or with Return; Esc leaves it as it was. `onNone`: an
 * empty field is a choice too, no number at all.
 */
function NumberField({
  label,
  value,
  least,
  most,
  unit,
  onSet,
  onNone,
}: {
  label: string
  value: number | null
  least: number
  most: number
  unit?: string
  onSet: (value: number) => void
  onNone?: () => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const keep = () => {
    const next = typed === null ? null : typedNumber(typed, least, most)
    setTyped(null)
    if (onNone && typed?.trim() === '') {
      if (value !== null) onNone()
    } else if (next !== null && next !== value) onSet(next)
  }
  return (
    <span className={styles.number}>
      <input
        className={`${styles.digits} ${onNone ? styles.orNone : ''}`}
        inputMode="numeric"
        aria-label={label}
        title={`${least} to ${most}${onNone ? ', or empty for no number' : ''}`}
        placeholder={onNone && 'No limit'}
        value={typed ?? String(value ?? '')}
        onChange={(event) => setTyped(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={keep}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          else if (event.key === 'Escape') setTyped(null)
        }}
      />
      {unit && <span className={styles.unit}>{unit}</span>}
    </span>
  )
}
