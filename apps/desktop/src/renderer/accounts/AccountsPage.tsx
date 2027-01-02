import {
  type Account,
  AGENT_NAMES,
  FAMILY_NAMES,
  isPaused,
  isUsedUp,
  loginChanged,
  type Pause,
  pausesAt,
} from '@vecdo/protocol'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import headingAntigravity from '../assets/heading-antigravity.svg'
import headingClaude from '../assets/heading-claude.svg'
import headingCodex from '../assets/heading-codex.svg'
import iconClock from '../assets/icon-clock-12.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconKey from '../assets/icon-key-18.svg'
import iconMore from '../assets/icon-more.svg'
import iconPause from '../assets/icon-pause-12.svg'
import iconReload from '../assets/icon-reload.svg'
import iconSwitch from '../assets/icon-switch.svg'
import { moment } from '../composer/limits.ts'
import { bridge } from '../engine.ts'
import { AccountTile, Button, Icon, logoColour, Toggle, WarnMark } from '../parts/parts.tsx'
import { usePlacement } from '../parts/placement.ts'
import { RenameField } from '../parts/RenameField.tsx'
import { MarkCounts } from '../parts/TaskMark.tsx'
import { shortPath } from '../settings/plan.ts'
import { SettingsHeading, SettingsList, SettingsRow } from '../settings/rows.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import styles from './AccountsPage.module.css'
import { AddAccount } from './AddAccount.tsx'
import { BudgetField } from './BudgetField.tsx'
import { CliProgramAction, CliUpdateNote } from './CliProgramAction.tsx'
import { updateNote, useCliPrograms } from './cli-programs.ts'
import { KeepAccounts } from './KeepAccounts.tsx'
import { PauseAt } from './PauseAt.tsx'
import {
  BARS,
  checkedText,
  type Group,
  goOnWithout,
  groupsOf,
  isShared,
  type Line,
  lineOf,
  nextChange,
  pauseTitle,
  planAndEmail,
  sharedLogins,
  usedUpWords,
  workingOn,
} from './plan.ts'
import { SignInFailed, SigningIn } from './SigningIn.tsx'
import {
  cancelSignIn,
  forgetFailed,
  isOf,
  type SignInMethod,
  signInTo,
  useFailedSignIns,
  useSignIns,
} from './sign-ins.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const HEADING_LOGOS: Record<string, string> = {
  claude: headingClaude,
  codex: headingCodex,
  antigravity: headingAntigravity,
}

/** What an old figure means, on hover and for a screen reader, which sees no hollow bars. */
const oldWords = ({ left, resets, why }: Line) =>
  [left === '–' ? `${resets}.` : `It had ${left} left ${resets}. What is left now is not known.`, why]
    .filter(Boolean)
    .join(' ')

/** Screen "4 Accounts": every account, what each has left, and whether tasks go on with another at a limit. */
export function AccountsPage({
  state,
  data,
  adding,
  onAdding,
}: {
  state: EngineState
  data: EngineData
  /** Add an account is open, like when the menu of accounts in the composer asked for it. */
  adding: boolean
  onAdding: (open: boolean) => void
}) {
  const { client } = state
  const [problem, setProblem] = useState<string | null>(null)
  const [keeping, setKeeping] = useState(false)
  const [checking, setChecking] = useState(false)
  // Also right when the next pause begins or ends, so that its row never says "Pauses" of a time that has come.
  const now = useNow(30_000, nextChange(data.accounts))
  const groups = groupsOf(data.accounts)
  const programs = useCliPrograms(client, data.settings?.cliPaths)
  const fail = (error: unknown) => setProblem(messageOf(error))
  const refresh = () => {
    setChecking(true)
    setProblem(null)
    void state.checkLogins().finally(() => setChecking(false))
  }
  const checked = checkedText(data.accounts, now)

  return (
    <div className={styles.page}>
      <div className={styles.content}>
        <div className={styles.header}>
          <div className={styles.text}>
            <h1 className={styles.title}>Connected accounts</h1>
            <p className={styles.subtitle}>Every account stays signed in. Any task can use any of them.</p>
          </div>
          {checked && (
            <span className={styles.checked} role="status">
              {checking ? 'Checking…' : checked}
            </span>
          )}
          {checked && (
            <Button look="secondary" disabled={checking} title="Ask every account what is left now" onClick={refresh}>
              <span className={styles.refresh}>
                <span className={checking ? styles.turning : styles.still}>
                  <Icon src={iconReload} size={13} colour="currentColor" />
                </span>
                Refresh
              </span>
            </Button>
          )}
          {sharedLogins(data.accounts).length > 1 && (
            <Button look="secondary" onClick={() => setKeeping(true)}>
              Separate accounts
            </Button>
          )}
          <Button onClick={() => onAdding(true)}>Add account</Button>
        </div>
        <div className={styles.rule}>
          <Icon src={iconSwitch} />
          <p className={styles.ruleText}>
            When an account reaches its limit, its tasks move to the account with the most left from the same agent.
          </p>
          <Toggle
            on={data.settings?.autoSwitch ?? false}
            label="Go on with another account at a limit"
            onChange={(on) => client.request('settings.set', { autoSwitch: on }).catch(fail)}
          />
        </div>
        {problem && <p className={styles.problem}>{problem}</p>}
        {groups.length === 0 && <p className={styles.empty}>No accounts yet. Add one to start a task.</p>}
        {groups.map((group, index) => (
          <GroupRows
            key={group.key}
            group={group}
            first={index === 0}
            state={state}
            data={data}
            now={now}
            onProblem={fail}
          />
        ))}
        <SettingsHeading title="Agents on this computer" />
        {programs.problem && programs.agents !== null && <p className={styles.problem}>{programs.problem}</p>}
        <SettingsList label="Agents on this computer">
          {programs.agents === null && (
            <SettingsRow name="Agent CLIs" detail={programs.problem ?? 'Checking this computer…'} control={null} />
          )}
          {programs.agents?.map((agent) => {
            const { family, path, version } = agent
            const note = updateNote(agent, programs.maintenance[family], programs.cliProblems[family])
            return (
              <SettingsRow
                key={family}
                name={AGENT_NAMES[family]}
                detail={
                  note ? (
                    <CliUpdateNote note={note} />
                  ) : path ? (
                    `${shortPath(path, bridge?.home ?? null)}${version ? `, version ${version}` : ''}`
                  ) : (
                    'Not installed'
                  )
                }
                wrap={!!note}
                control={
                  <CliProgramAction
                    agent={agent}
                    maintenance={programs.maintenance[family]}
                    onMaintain={(action) => family !== 'echo' && void programs.maintain(family, action)}
                    onCancel={async () => {
                      if (family !== 'echo') await programs.cancel(family)
                    }}
                  />
                }
              />
            )
          })}
        </SettingsList>
      </div>
      {keeping && <KeepAccounts client={client} accounts={data.accounts} onClose={() => setKeeping(false)} />}
      {adding && <AddAccount state={state} onClose={() => onAdding(false)} />}
    </div>
  )
}

function Heading({ group }: { group: Group }) {
  return (
    <span className={styles.heading}>
      <span className={styles.headingLogo}>
        {group.key === 'keys' ? (
          <Icon src={iconKey} size={14.4} />
        ) : (
          HEADING_LOGOS[group.key] && (
            <Icon src={HEADING_LOGOS[group.key] ?? ''} size={18} colour={logoColour(group.key)} />
          )
        )}
      </span>
      <span className={styles.headingName}>{group.key === 'keys' ? 'API keys' : FAMILY_NAMES[group.key]}</span>
    </span>
  )
}

/** The accounts of one agent, or the API keys. The first group has the names of the columns next to its heading. */
function GroupRows({
  group,
  first,
  state,
  data,
  now,
  onProblem,
}: {
  group: Group
  first: boolean
  state: EngineState
  data: EngineData
  now: number
  onProblem: (error: unknown) => void
}) {
  return (
    <>
      {first ? (
        <div className={styles.columns}>
          <Heading group={group} />
          <span className={styles.nowColumn}>Left now</span>
          <span className={styles.weekColumn}>
            <span className={styles.wide}>Left this week</span>
            <span className={styles.narrow}>Week</span>
          </span>
          <span className={styles.workingColumn}>
            <span className={styles.wide}>Tasks now</span>
            <span className={styles.narrow}>Tasks</span>
          </span>
          <span className={styles.moreColumn} />
        </div>
      ) : (
        <div className={styles.groupHeading}>
          <Heading group={group} />
        </div>
      )}
      <div className={styles.list}>
        {group.accounts.map((account) => (
          <AccountLine key={account.id} account={account} state={state} data={data} now={now} onProblem={onProblem} />
        ))}
      </div>
    </>
  )
}

/** Account line, with "…" for what can be done with it. */
function AccountLine({
  account,
  state,
  data,
  now,
  onProblem,
}: {
  account: Account
  state: EngineState
  data: EngineData
  /** The time now, so that a pause whose time comes shows without another change. */
  now: number
  onProblem: (error: unknown) => void
}) {
  const { client } = state
  const line = lineOf(account, data.chats, now)
  const hasTasks = line.tasks.length > 0
  const [menu, setMenu] = useState(false)
  const [pausing, setPausing] = useState(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  const budgetButton = useRef<HTMLButtonElement>(null)
  const [renaming, setRenaming] = useState(false)
  const [budgeting, setBudgeting] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const run = async (what: string, work: () => Promise<unknown>) => {
    setMenu(false)
    setBusy(what)
    try {
      await work()
    } catch (error) {
      onProblem(error)
    } finally {
      setBusy(null)
    }
  }

  // Its sign-in, wherever in this window it began, like in the setup. It never makes the row wait: Cancel frees it at once.
  const signIn = useSignIns(client).find(isOf(account.id))
  const failed = useFailedSignIns([account]).find(isOf(account.id))
  const begin = (method: SignInMethod) => {
    setMenu(false)
    signInTo(client, account, method).catch(() => {}) // the row says why
  }

  const pause = (pause: Pause | null) =>
    void run(pause === null ? 'Resuming…' : 'Pausing…', () =>
      client.request('account.pause', { id: account.id, pause }),
    )
  const planned = pausesAt(account, now)
  const pauses = line.pause && (line.pause.now ? 'paused' : 'soon')
  const moves = goOnWithout(account, data.accounts, data.chats, data.settings?.autoSwitch ?? false)
  // What was clicked goes with the pause: the focus stays in the row.
  const resume = () => {
    pause(null)
    moreButton.current?.focus()
  }
  const changed = loginChanged(account)
  const setsBudget = account.budget === null ? 'Set a budget' : 'Change the budget'
  return (
    <div className={styles.entry}>
      <div className={styles.line} data-paused={line.pause?.now || undefined}>
        <AccountTile account={account} size="medium" />
        <div
          className={styles.names}
          data-pause={(!busy && !renaming && pauses) || undefined}
          data-renaming={renaming || undefined}
        >
          {renaming ? (
            <RenameField
              value={account.label}
              label="Name of the account"
              onDone={(label) => {
                setRenaming(false)
                if (label && label !== account.label) {
                  void run('Renaming…', () => client.request('account.rename', { id: account.id, label }))
                }
              }}
            />
          ) : (
            <p className={styles.name} title={account.label}>
              {account.label}
            </p>
          )}
          {line.pause && !renaming && (
            <span className={styles.state}>
              <span className={styles.pill} data-pause={pauses} title={pauseTitle(account, moves, now)}>
                <Icon src={line.pause.now ? iconPause : iconClock} size={12} colour="currentColor" />
                {line.pause.words}
                {!line.pause.now && (
                  <button
                    type="button"
                    className={styles.takeBack}
                    aria-label="Do not pause it"
                    title="Do not pause it"
                    onClick={resume}
                  >
                    <Icon src={iconClose} size={10} colour="currentColor" />
                  </button>
                )}
              </span>
              {line.pause.now && (
                <button type="button" className={styles.resume} title="Vecdo may choose it again" onClick={resume}>
                  Resume
                </button>
              )}
            </span>
          )}
          {account.kind === 'key' && !busy ? (
            <span className={styles.budget}>
              <span className={styles.plan}>{planAndEmail(line)}</span>
              <button
                ref={budgetButton}
                type="button"
                className={styles.resume}
                aria-expanded={budgeting}
                aria-label={`${setsBudget} for ${account.label}`}
                title="Nobody is asked for money as far as its budget"
                onClick={() => setBudgeting(!budgeting)}
              >
                {account.budget === null ? 'Set a budget' : 'Change'}
              </button>
            </span>
          ) : (
            <p className={line.signedIn ? styles.plan : styles.planOut}>{busy ?? planAndEmail(line)}</p>
          )}
        </div>
        <div className={styles.now} title={line.unsure ? oldWords(line) : undefined}>
          {line.signedIn ? (
            <>
              {line.unsure && <span className={styles.forReaders}>{oldWords(line)}</span>}
              <span className={styles.level} aria-hidden>
                {Array.from({ length: BARS }, (_, index) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: the bars of a level are its places
                    key={index}
                    className={
                      line.unsure
                        ? styles.barUnsure
                        : index < line.bars
                          ? line.low
                            ? styles.barLow
                            : styles.bar
                          : styles.barGone
                    }
                  />
                ))}
              </span>
              <span className={line.unsure ? styles.leftUnsure : line.low ? styles.leftLow : styles.left}>
                {line.left}
              </span>
              {isUsedUp(account) && <WarnMark words={usedUpWords(now)} />}
              <span className={styles.resets}>{line.resets}</span>
            </>
          ) : (
            !signIn &&
            !failed && (
              <Button look="secondary" onClick={() => begin('account.login')}>
                Sign in
              </Button>
            )
          )}
        </div>
        <span className={line.unsure ? styles.weekOld : styles.week}>{line.week}</span>
        <span className={hasTasks ? styles.working : styles.notWorking}>
          {hasTasks ? <MarkCounts counts={line.tasks} /> : 'None'}
        </span>
        <span className={styles.moreWrap}>
          <button
            ref={moreButton}
            type="button"
            className={styles.more}
            aria-label={`More for ${account.label}`}
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            <Icon src={iconMore} />
          </button>
          {menu && (
            <LineMenu
              anchor={moreButton}
              onClose={() => setMenu(false)}
              items={[
                { label: 'Rename', run: () => setRenaming(true) },
                ...(account.kind === 'key' ? [{ label: `${setsBudget}…`, run: () => setBudgeting(true) }] : []),
                ...(account.kind === 'login'
                  ? [
                      {
                        label: 'Refresh this account',
                        run: () => void run('Asking…', () => client.request('account.check', { id: account.id })),
                      },
                      {
                        label: 'Sign in again',
                        disabled: signIn !== undefined,
                        run: () => begin('account.login'),
                      },
                    ]
                  : []),
                // The first login of the computer shares the folder of the user's own CLI.
                ...(account.kind === 'login' && account.home === null && account.family !== 'antigravity'
                  ? [
                      {
                        label: 'Give it a folder of its own',
                        title: `Its agents then never reach the settings of your own ${FAMILY_NAMES[account.family]}. You sign in once more, in the browser.`,
                        disabled: hasTasks || signIn !== undefined,
                        run: () => begin('account.separate'),
                      },
                    ]
                  : []),
                ...(isPaused(account, now)
                  ? [{ label: 'Resume', apart: true, run: resume }]
                  : planned === null
                    ? [{ label: 'Pause…', apart: true, run: () => setPausing(true) }]
                    : [
                        {
                          label: 'Change the pause…',
                          note: moment(planned, now),
                          apart: true,
                          run: () => setPausing(true),
                        },
                        { label: 'Do not pause it', run: resume },
                      ]),
                {
                  label: hasTasks ? 'Remove (it works on a task)' : 'Remove',
                  danger: true,
                  apart: true,
                  disabled: hasTasks,
                  run: () => void run('Removing…', () => client.request('account.remove', { id: account.id })),
                },
              ]}
            />
          )}
        </span>
      </div>
      {pausing && (
        <PauseAt
          client={client}
          account={account}
          working={workingOn(account, data.chats)}
          moves={moves}
          now={now}
          onClose={() => {
            setPausing(false)
            moreButton.current?.focus()
          }}
        />
      )}
      {signIn && (
        <div className={styles.signingIn}>
          <SigningIn
            client={client}
            signIn={signIn}
            family={account.family}
            onAgain={() => begin(signIn.method)}
            onCancel={() => cancelSignIn(client, account.id)}
          />
        </div>
      )}
      {budgeting && (
        <div className={styles.budgeting}>
          <BudgetField
            client={client}
            account={account}
            onClose={() => {
              setBudgeting(false)
              budgetButton.current?.focus()
            }}
          />
        </div>
      )}
      {!signIn && failed && (
        <div className={styles.signingIn}>
          <SignInFailed
            failed={failed}
            family={account.family}
            onAgain={() => {
              begin(failed.method)
              moreButton.current?.focus()
            }}
            onClose={() => {
              forgetFailed(account.id)
              moreButton.current?.focus()
            }}
          />
        </div>
      )}
      {!changed && !signIn && !failed && isShared(account) && (
        <div className={styles.shared}>
          <p className={styles.sharedText}>
            This account shares your {AGENT_NAMES[account.family]} sign-in with the terminal. Only separate it if you
            want to use a different account there. Separating it opens a new sign-in.
          </p>
          <Button look="secondary" onClick={() => begin('account.separate')}>
            Separate account
          </Button>
        </div>
      )}
      {changed && !signIn && (
        <div className={styles.changed} role="alert">
          <p className={styles.changedText}>
            {account.home === null ? `Its ${FAMILY_NAMES[account.family]} is signed in as ` : 'It is signed in as '}
            <strong>{changed}</strong>
            {account.home === null ? ' now, like after a sign-in in your terminal. ' : ' now. '}
            This account is <strong>{account.email}</strong>, so Vecdo does not use it until you choose.
          </p>
          <span className={styles.changedButtons}>
            {account.home === null && account.family !== 'antigravity' && (
              <Button
                look="secondary"
                title="You sign in as this account once more, in the browser, in a folder of its own. Your terminal keeps its own sign-in."
                onClick={() => begin('account.separate')}
              >
                Keep {account.email}
              </Button>
            )}
            {account.home !== null && (
              <Button
                look="secondary"
                title="Sign in as this account again, in the browser"
                onClick={() => begin('account.login')}
              >
                Sign in as {account.email}
              </Button>
            )}
            <Button onClick={() => void run('Taking it…', () => client.request('account.follow', { id: account.id }))}>
              Use {changed} here
            </Button>
          </span>
        </div>
      )}
    </div>
  )
}

/** The time now, again and again, for words like "Checked 3m ago", and at the time `next`. */
function useNow(every: number, next: number | null): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const wait = () => {
      const left = next === null ? every : next - Date.now()
      return left > 0 ? Math.min(every, left + 50) : every // a timer can come a moment early
    }
    const tick = () => {
      setNow(Date.now())
      timer = setTimeout(tick, wait())
    }
    let timer = setTimeout(tick, wait())
    return () => clearTimeout(timer)
  }, [every, next])
  return now
}

interface MenuItem {
  label: string
  note?: string
  run: () => void
  danger?: boolean
  disabled?: boolean
  title?: string
  /** A thin line above it: it begins another kind of things, like those about pausing. */
  apart?: boolean
}

/** The small menu of "…". Removing is asked again in the menu, because the key of an API key leaves the keychain. */
function LineMenu({
  anchor,
  items,
  onClose,
}: {
  /** The "…" that opened it, which it opens next to, like every menu. */
  anchor: RefObject<HTMLElement | null>
  items: MenuItem[]
  onClose: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const [sure, setSure] = useState<string | null>(null)
  const placement = usePlacement(anchor, menu, { align: 'right' })
  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !anchor.current?.contains(target)) onClose()
    }
    const onEscape = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', onEscape)
    }
  }, [anchor, onClose])
  return createPortal(
    <div ref={menu} className={styles.lineMenu} {...placement} role="menu">
      {items.map((item) => (
        <button
          key={item.label}
          data-apart={item.apart}
          type="button"
          role="menuitem"
          className={item.danger ? styles.dangerItem : styles.item}
          disabled={item.disabled}
          title={item.title}
          onClick={() => {
            if (item.danger && sure !== item.label) return setSure(item.label)
            item.run()
            onClose()
          }}
        >
          {item.danger && sure === item.label ? `${item.label}: are you sure?` : item.label}
          {item.note && <span className={styles.note}>{item.note}</span>}
        </button>
      ))}
    </div>,
    document.body,
  )
}
