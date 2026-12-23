import { BOT_DEFAULTS, BOT_WAKES_A_DAY, type BotSettings, FAMILY_NAMES, type Settings } from '@vecdo/protocol'
import { useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import { botPicker, choiceHeld } from '../bot/choice.ts'
import {
  botLogins,
  haltedWords,
  loginDetail,
  MAY_DO,
  problemHere,
  typedNumber,
  type WakeChoice,
  wakeChoiceOf,
  worksOnWords,
} from '../bot/plan.ts'
import { ModelMenu } from '../composer/ModelMenu.tsx'
import { Button, CheckBox, Icon, Segmented, Tile, Toggle } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { BotLearned } from './BotLearned.tsx'
import { BotNotes } from './BotNotes.tsx'
import page from './page.module.css'
import { FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import { useTicks } from './useTicks.ts'
import styles from './VecdoBotPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const WAKES: { value: WakeChoice; label: string }[] = [
  { value: 'usual', label: `Default · ${BOT_WAKES_A_DAY}` },
  { value: 'none', label: 'Unlimited' },
  { value: 'own', label: 'Custom' },
]

/**
 * Settings / Vecdo Bot, as the owner chose on 2026-12-19: whether it is on and answers for the user, what it may do, the
 * logins that it and its tasks may use, its brakes, the one button that stops all of it, and the notes that it keeps for
 * itself. Only the user changes what is here: the engine gives the bot no tool for it.
 */
export function VecdoBotPage({
  state,
  data,
  settings,
  busy,
  onOpen,
  onStop,
  onResume,
}: {
  state: EngineState
  data: EngineData
  settings: Settings
  /** A stop or a resume is on its way. */
  busy: boolean
  onOpen: () => void
  onStop: () => void
  onResume: () => void
}) {
  const { client } = state
  const { bot } = data
  const own = settings.vecdoBot ?? BOT_DEFAULTS
  const [problem, setProblem] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)
  /** Only what changes: the engine keeps the rest as it is. */
  const change = async (changes: Partial<Omit<BotSettings, 'on'>>) => {
    setProblem(null)
    await client.request('settings.set', { vecdoBot: changes }).catch((error: unknown) => setProblem(messageOf(error)))
  }
  /** The ids of its chat, made here, so that the same click sent again makes no second one. */
  const ids = useRef({ projectId: crypto.randomUUID(), workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID() })
  /** "Custom" was chosen, also while the number is still the usual one. */
  const [custom, setCustom] = useState(false)
  const chooser = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const { ids: ticks, tick } = useTicks(own.logins, (logins) => change({ logins }))

  if (!bot)
    return (
      <div className={page.page}>
        <div className={page.content}>
          <h1 className={page.title}>Vecdo Bot</h1>
          <p className={page.intro}>The engine of Vecdo is older than this window and does not know Vecdo Bot yet.</p>
        </div>
      </div>
    )

  const turn = (on: boolean) => {
    setProblem(null)
    setSwitching(true)
    client
      // That it answers for the user is part of turning it on, unless they took that away before.
      .request('bot.switch', { on, ...ids.current, ...(on ? { answers: own.answers ?? true } : {}) })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setSwitching(false))
  }
  const picker = botPicker({ bot, accounts: data.accounts, settings }, (worksOn) => void change({ worksOn }))
  const logins = botLogins(data.accounts, ticks)
  const ticked = logins.filter(({ id }) => ticks.includes(id)).length
  const hindered = problemHere(bot, data.accounts, ticks)
  const choice = custom ? 'own' : wakeChoiceOf(own.wakesADay, BOT_WAKES_A_DAY)
  const { brakes } = bot.board
  /** Whether it answers, or would once it is on. */
  const answers = own.answers ?? !bot.on
  const halted = bot.on && bot.halted ? haltedWords(bot.halted) : null

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Vecdo Bot</h1>
        <p className={page.intro}>
          One chat that starts, watches and answers your tasks in every project. Only you change what is on this page:
          the bot cannot.
        </p>
        <div className={page.gap} />
        <SettingsList label="Vecdo Bot">
          <SettingsRow
            name="Vecdo Bot"
            wrap
            detail={
              bot.on
                ? 'On. Turned off, nothing wakes it, and its tasks work on as your own. Its chat and its notes stay.'
                : 'Off: nothing is woken. On: Vecdo wakes it when something happens, each time in a new session.'
            }
            control={
              <span className={page.rowActions}>
                {bot.chatId && (
                  <Button look="ghost" onClick={onOpen}>
                    Open its chat
                  </Button>
                )}
                <Toggle on={bot.on} label="Vecdo Bot" disabled={switching} onChange={turn} />
              </span>
            }
          />
          <SettingsRow
            name="Answers for you"
            wrap
            detail={
              answers
                ? 'What can be undone, and what you handed over, in the tasks that it leads. Each answer is marked “by the bot” and counts for nothing else. The rest comes to you, prepared. Turned off, it answers nothing any more, at once.'
                : 'Off: every question of its tasks comes to you, and it may only suggest an answer.'
            }
            control={
              <Toggle on={answers} label="Vecdo Bot answers for you" onChange={(on) => void change({ answers: on })} />
            }
          />
          <SettingsRow
            name="Works on"
            wrap
            detail={
              choiceHeld(own, picker.choice, data.accounts) ??
              'The bot itself, not its tasks: an Opus of a Claude login that you tick, never an API key. Left to Vecdo, it is the one with the most left. The same choice stands in its composer.'
            }
            control={
              picker.accounts.length > 0 ? (
                <>
                  <button
                    ref={chooser}
                    type="button"
                    className={styles.worksOn}
                    aria-label="Works on"
                    aria-haspopup="menu"
                    aria-expanded={choosing}
                    onClick={() => setChoosing(!choosing)}
                  >
                    {own.worksOn ? '' : 'Vecdo chooses · '}
                    {worksOnWords(bot, data.allAccounts)}
                    <Icon src={iconChevronDown} size={12} />
                  </button>
                  {choosing && <ModelMenu anchor={chooser} {...picker} onClose={() => setChoosing(false)} />}
                </>
              ) : (
                <FixedValue>{worksOnWords(bot, data.allAccounts)}</FixedValue>
              )
            }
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

        <SettingsHeading
          title="What it may do"
          note={answers ? 'In the tasks that it leads' : 'Only while it answers'}
        />
        <SettingsList label="What it may do">
          {MAY_DO.map(({ name, detail, how }) => (
            <SettingsRow key={name} name={name} wrap detail={detail} control={<FixedValue>{how}</FixedValue>} />
          ))}
        </SettingsList>
        <p className={page.note}>
          Vecdo tells from the command itself what it is, never from what an agent says of it. What it cannot tell is
          yours.
        </p>

        {bot.learned && <BotLearned learned={bot.learned} />}

        <SettingsHeading title="Logins it and its tasks may use" note={`${ticked} of ${logins.length} ticked`} />
        <SettingsList label="Logins it may use">
          {logins.length === 0 && (
            <p className={styles.empty}>No login yet. Add one of Claude in Settings › Accounts first.</p>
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
          Its tasks start only on these, and move only to these at a limit. An API key is never among them.
        </p>

        <SettingsHeading title="Brakes" note="They hold it instead of a question each time" />
        <SettingsList label="Brakes">
          <SettingsRow
            name="Agents at once"
            wrap
            detail={`More wait in its todo list until one ends. Now ${brakes.agents.used}.`}
            control={
              <NumberField
                label="Agents at once"
                value={own.agents}
                least={1}
                most={30}
                onSet={(agents) => change({ agents })}
              />
            }
          />
          <SettingsRow
            name="Keep for you of every login"
            wrap
            detail="The bot and its tasks start nothing new on a login below this."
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
            name="Wake-ups a day"
            wrap
            detail={`Today ${brakes.wakes.used}. One costs about as much as a short message. Your messages and questions of its tasks always wake it.`}
            control={
              <span className={page.rowActions}>
                {choice === 'own' && (
                  <NumberField
                    label="Wake-ups a day"
                    value={own.wakesADay ?? BOT_WAKES_A_DAY}
                    least={10}
                    most={5_000}
                    onSet={(wakesADay) => change({ wakesADay })}
                  />
                )}
                <Segmented<WakeChoice>
                  choices={WAKES}
                  value={choice}
                  label="Wake-ups a day"
                  onChange={(next) => {
                    setCustom(next === 'own')
                    if (next !== 'own') change({ wakesADay: next === 'none' ? null : BOT_WAKES_A_DAY })
                    else if (own.wakesADay === null) change({ wakesADay: BOT_WAKES_A_DAY })
                  }}
                />
              </span>
            }
          />
          <SettingsRow
            name="Tasks it starts a day"
            wrap
            detail={`Today ${brakes.tasks.used}.`}
            control={
              <NumberField
                label="Tasks it starts a day"
                value={own.tasksADay}
                least={1}
                most={500}
                onSet={(tasksADay) => change({ tasksADay })}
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

        {bot.chatId && <BotNotes client={client} />}
        {problem && <p className={page.problem}>{problem}</p>}
      </div>
    </div>
  )
}

/** A number that the user types. It counts once the field is left or with Return; Esc leaves it as it was. */
function NumberField({
  label,
  value,
  least,
  most,
  unit,
  onSet,
}: {
  label: string
  value: number
  least: number
  most: number
  unit?: string
  onSet: (value: number) => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const keep = () => {
    const next = typed === null ? null : typedNumber(typed, least, most)
    setTyped(null)
    if (next !== null && next !== value) onSet(next)
  }
  return (
    <span className={styles.number}>
      <input
        className={styles.digits}
        inputMode="numeric"
        aria-label={label}
        title={`${least} to ${most}`}
        value={typed ?? String(value)}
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
