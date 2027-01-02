import {
  type Account,
  AGENT_NAMES,
  type Agent,
  type Effort,
  FAMILY_NAMES,
  type Family,
  isUsedUp,
  type Settings,
} from '@vecdo/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import { AddAccount, type Kind } from '../accounts/AddAccount.tsx'
import { BudgetField } from '../accounts/BudgetField.tsx'
import { CliProgramAction, CliUpdateNote } from '../accounts/CliProgramAction.tsx'
import { type CliAction, updateNote, useCliPrograms } from '../accounts/cli-programs.ts'
import { isShared, lineOf, usedUpWords, weekOf } from '../accounts/plan.ts'
import { SignInFailed, SigningIn } from '../accounts/SigningIn.tsx'
import {
  cancelSignIn,
  forgetFailed,
  isOf,
  type SignInMethod,
  signInTo,
  useFailedSignIns,
  useSignIns,
} from '../accounts/sign-ins.ts'
import headingAntigravity from '../assets/heading-antigravity.svg'
import headingClaude from '../assets/heading-claude.svg'
import headingCodex from '../assets/heading-codex.svg'
import iconChevronDown from '../assets/icon-chevron-down-14.svg'
import iconKey from '../assets/icon-key-18.svg'
import iconNext from '../assets/icon-next.svg'
import modelAntigravity from '../assets/model-antigravity.svg'
import modelClaude from '../assets/model-claude.svg'
import modelCodex from '../assets/model-codex.svg'
import { bridge } from '../engine.ts'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { AccountTile, Button, Dot, Icon, logoColour, StateMark, Toggle, WarnMark } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import styles from './AgentsPage.module.css'
import page from './page.module.css'
import {
  type AgentTab,
  accountsOf,
  agentTabs,
  defaultLabel,
  detailsOf,
  effortLabel,
  headingNote,
  modelsOf,
  secondLine,
  shortPath,
  startsHere,
  statusOf,
  tabName,
  telemetryRow,
  withoutDefault,
} from './plan.ts'
import { Choice, FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const LOGOS: Record<AgentTab, string> = {
  claude: headingClaude,
  codex: headingCodex,
  antigravity: headingAntigravity,
  echo: modelClaude,
  keys: iconKey,
}

const MODEL_ICONS: Record<Family, string> = {
  claude: modelClaude,
  codex: modelCodex,
  antigravity: modelAntigravity,
  echo: modelClaude,
}

/**
 * Screens "10 to 13 Settings, Agents", called Accounts since 2026-12-08 like the page of the sidebar, as the owner asked:
 * the accounts of each agent and of the API keys, with what is left of their week, and what counts for all of them.
 */
export function AgentsPage({ state, data }: { state: EngineState; data: EngineData }) {
  const { client } = state
  const [tab, setTab] = useState<AgentTab>('claude')
  const [opened, setOpened] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const settings = data.settings
  const accounts = accountsOf(data.accounts, tab)
  const programs = useCliPrograms(client, settings?.cliPaths)
  const { agents } = programs
  // The page begins at one agent, and why a sign-in did not work stands at its account, which can be in another tab.
  const failed = useFailedSignIns(data.accounts)
  const hasFailed = (each: AgentTab) => accountsOf(data.accounts, each).some(({ id }) => failed.some(isOf(id)))

  const run = (work: Promise<unknown>) => {
    setProblem(null)
    work.catch((error: unknown) => setProblem(messageOf(error)))
  }
  const change = (changes: Partial<Settings>) => run(client.request('settings.set', changes))
  const agent = agents?.find((agent) => agent.family === tab) ?? null

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Accounts</h1>
        <div className={styles.tabs} role="tablist">
          {agentTabs(data.accounts).map((each) => (
            <button
              key={each}
              type="button"
              role="tab"
              aria-selected={each === tab}
              className={each === tab ? styles.tabSelected : styles.tab}
              onClick={() => {
                setTab(each)
                setOpened(null)
              }}
            >
              <Icon
                className={styles.logo}
                src={LOGOS[each]}
                size={18}
                colour={each === 'keys' ? undefined : logoColour(each)}
              />
              <span className={styles.tabName}>{tabName(each)}</span>
              {hasFailed(each) && <StateMark is="failed" label="A sign-in did not work" />}
            </button>
          ))}
        </div>

        <SettingsHeading
          title={tab === 'keys' ? 'API keys' : 'Connected accounts'}
          note={headingNote(accounts, tab)}
          action={
            <Button look="secondary" onClick={() => setAdding(true)}>
              {tab === 'keys' ? 'Add key' : 'Add account'}
            </Button>
          }
        />
        {accounts.length === 0 ? (
          <SettingsList>
            <p className={styles.empty}>
              {tab === 'keys'
                ? 'No API keys. A key costs money for every message, so Vecdo only uses one when you choose it, as far as the budget that you set.'
                : `No accounts of ${AGENT_NAMES[tab]} yet.`}
            </p>
          </SettingsList>
        ) : (
          <SettingsList label={tab === 'keys' ? 'API keys' : 'Connected accounts'}>
            {accounts.map((account) => (
              <AccountRow
                key={account.id}
                state={state}
                data={data}
                account={account}
                open={opened === account.id}
                starts={startsHere(settings, account)}
                onToggle={() => setOpened(opened === account.id ? null : account.id)}
                onProblem={setProblem}
              />
            ))}
          </SettingsList>
        )}
        {(problem ?? programs.problem) && <p className={page.problem}>{problem ?? programs.problem}</p>}

        {settings && tab !== 'keys' && (
          <AgentSettings
            family={tab}
            settings={settings}
            accounts={data.accounts}
            agent={agent}
            looking={agents === null}
            maintenance={programs.maintenance[tab] ?? agent?.maintenance}
            cliProblem={programs.cliProblems[tab]}
            onMaintain={(action) => tab !== 'echo' && void programs.maintain(tab, action)}
            onCancel={async () => {
              if (tab !== 'echo') await programs.cancel(tab)
            }}
            onChange={change}
            onProblem={setProblem}
          />
        )}
        {tab === 'keys' && (
          <>
            <SettingsHeading title="All API keys" />
            <SettingsList>
              <SettingsRow
                name="Only when you choose it"
                detail="A task never moves to a key by itself. Vecdo Bot uses only those that you tick in Settings › Vecdo Bot."
                wrap
                control={<FixedValue>Always on</FixedValue>}
              />
              <SettingsRow
                name="Within its monthly budget"
                detail="You hear of it at 80%, and at its end the tasks of the key stop at a safe point."
                wrap
                control={<FixedValue>Does not ask</FixedValue>}
              />
              {accounts.some(({ budget }) => budget === null) && (
                <SettingsRow
                  name="Without a budget"
                  detail="Each task stops and asks before it spends, and again after each $5."
                  wrap
                  control={<FixedValue>Asks</FixedValue>}
                />
              )}
            </SettingsList>
          </>
        )}
      </div>
      {adding && (
        <AddAccount
          state={state}
          start={(tab === 'keys' ? 'key' : tab === 'echo' ? 'claude' : tab) satisfies Kind}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  )
}

/** Settings / Account, and under it Settings / Account details while it is open. */
function AccountRow({
  state,
  data,
  account,
  open,
  starts,
  onToggle,
  onProblem,
}: {
  state: EngineState
  data: EngineData
  account: Account
  open: boolean
  /** Whether the user set it as the login that new tasks start on. `null`: they cannot. */
  starts: boolean | null
  onToggle: () => void
  onProblem: (problem: string | null) => void
}) {
  const { client } = state
  const [busy, setBusy] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const [newKey, setNewKey] = useState<string | null>(null)
  const [budgeting, setBudgeting] = useState(false)
  const changeBudget = useRef<HTMLButtonElement>(null)
  const line = lineOf(account, data.chats)
  const week = weekOf(account)
  const status = statusOf(account)
  const key = account.kind === 'key'
  const macOS = (bridge?.platform ?? 'darwin') === 'darwin'

  // biome-ignore lint/correctness/useExhaustiveDependencies: closing it forgets a half-done remove, key or budget
  useEffect(() => {
    setSure(false)
    setNewKey(null)
    setBudgeting(false)
  }, [open])

  // Its sign-in, wherever in this window it began. The browser may never come back, so the user can always cancel it.
  const signIn = useSignIns(client).find(isOf(account.id))
  const failed = useFailedSignIns([account]).find(isOf(account.id))
  const begin = (method: SignInMethod) => {
    onProblem(null)
    signInTo(client, account, method).catch(() => {}) // the row says why
  }
  const head = useRef<HTMLButtonElement>(null)
  const whyNot = !signIn && failed && (
    <SignInFailed
      failed={failed}
      family={account.family}
      onAgain={() => {
        begin(failed.method)
        if (!open) onToggle() // the open row says how far it is
        head.current?.focus()
      }}
      onClose={() => {
        forgetFailed(account.id)
        head.current?.focus()
      }}
    />
  )

  const act = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name)
    onProblem(null)
    try {
      await work()
    } catch (error) {
      onProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={open ? styles.accountOpen : styles.account}>
      <button ref={head} type="button" className={styles.accountHead} aria-expanded={open} onClick={onToggle}>
        <AccountTile account={account} size="medium" />
        <span className={styles.accountText}>
          <span className={styles.accountName}>
            <span className={styles.accountLabel}>{account.label}</span>
            {isShared(account) && (
              <span className={styles.badge} title="It uses the sign-in of your terminal, which can change it">
                Terminal account
              </span>
            )}
            {starts && (
              <span className={styles.badge} title="While it has nothing left, Vecdo starts them on another one">
                New tasks start here
              </span>
            )}
          </span>
          <span className={styles.accountDetail}>{secondLine(account)}</span>
        </span>
        {week && <Week left={week.left} resets={week.resets} low={week.low} old={week.old} />}
        <span className={styles.status}>
          {key ? (
            <>
              <span className={styles.bars} aria-hidden>
                {[0, 1, 2, 3, 4].map((bar) => (
                  <span
                    key={bar}
                    className={bar < line.bars ? (line.low ? styles.barLow : styles.bar) : styles.barGone}
                  />
                ))}
              </span>
              <span className={line.low ? styles.statusLow : styles.statusText}>
                {account.budget === null ? 'Asks first' : `${line.left} left`}
              </span>
              {isUsedUp(account) && <WarnMark words={usedUpWords()} />}
            </>
          ) : (
            <>
              {status.connected ? <Dot colour="var(--status-done)" size={7} /> : <span className={styles.dotOff} />}
              <span className={styles.statusText}>{status.text}</span>
            </>
          )}
        </span>
        <span className={styles.plan}>
          {!key ? line.plan : account.budget === null ? 'No budget' : line.plan.replace('Up to ', '')}
        </span>
        <Icon src={open ? iconChevronDown : iconNext} size={14} />
      </button>

      {!open && whyNot && <div className={styles.failed}>{whyNot}</div>}
      {open && (
        <div className={styles.details}>
          {detailsOf(account, data.chats, { macOS, home: bridge?.home ?? null }).map((detail) =>
            detail.budget && budgeting ? (
              <div key={detail.label} className={styles.detailOpen}>
                <span className={styles.detailLabel}>{detail.label}</span>
                <BudgetField
                  client={client}
                  account={account}
                  onClose={() => {
                    setBudgeting(false)
                    // The button is back only after this: the focus stays where the user was.
                    requestAnimationFrame(() => changeBudget.current?.focus())
                  }}
                />
              </div>
            ) : (
              <div key={detail.label} className={styles.detail}>
                <span className={styles.detailLabel}>{detail.label}</span>
                <span className={detail.code ? styles.detailCode : styles.detailValue} title={detail.value}>
                  {detail.value}
                </span>
                {detail.budget && (
                  <Button
                    ref={changeBudget}
                    look="secondary"
                    aria-label={`${account.budget === null ? 'Set a budget' : 'Change the budget'} for ${account.label}`}
                    onClick={() => setBudgeting(true)}
                  >
                    {account.budget === null ? 'Set a budget' : 'Change'}
                  </Button>
                )}
              </div>
            ),
          )}
          {newKey !== null && (
            <div className={styles.detail}>
              <span className={styles.detailLabel}>New key</span>
              <input
                className={styles.keyInput}
                type="password"
                placeholder="Paste the new key"
                value={newKey}
                // biome-ignore lint/a11y/noAutofocus: the field opens because the user wants to paste into it
                autoFocus
                onChange={(event) => setNewKey(event.target.value)}
                onKeyDown={(event) => event.key === 'Escape' && setNewKey(null)}
              />
            </div>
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
          {whyNot && <div className={styles.signingIn}>{whyNot}</div>}
          <div className={styles.buttons}>
            <Button
              look="secondary"
              disabled={busy !== null}
              onClick={() => void act('check', () => client.request('account.check', { id: account.id }))}
            >
              {busy === 'check' ? 'Checking…' : 'Check again'}
            </Button>
            {key ? (
              newKey === null ? (
                <Button look="secondary" disabled={busy !== null} onClick={() => setNewKey('')}>
                  Replace key
                </Button>
              ) : (
                <Button
                  look="secondary"
                  disabled={busy !== null || !newKey.trim()}
                  onClick={() =>
                    void act('key', async () => {
                      await client.request('account.change', { id: account.id, secret: newKey.trim() })
                      setNewKey(null)
                    })
                  }
                >
                  {busy === 'key' ? 'Saving…' : 'Save the new key'}
                </Button>
              )
            ) : (
              !signIn && (
                <Button look="secondary" disabled={busy !== null} onClick={() => begin('account.login')}>
                  Sign in again
                </Button>
              )
            )}
            {starts !== null && (
              <Button
                look="secondary"
                disabled={busy !== null}
                title={
                  starts
                    ? 'New tasks start on the account of your last message again'
                    : 'New tasks start on it, also after a message on another one'
                }
                onClick={() =>
                  void act('starts', () => client.request('settings.set', { startsOn: starts ? null : account.id }))
                }
              >
                {starts ? 'Stop starting new tasks here' : 'Start new tasks here'}
              </Button>
            )}
            {isShared(account) && !signIn && (
              <Button
                look="secondary"
                disabled={busy !== null}
                title="Gives it a folder of its own, so that a sign-in in your terminal never changes it. You sign in once more."
                onClick={() => begin('account.separate')}
              >
                Keep it as it is
              </Button>
            )}
            <button
              type="button"
              className={styles.remove}
              disabled={busy !== null}
              onClick={() => {
                if (!sure) return setSure(true)
                void act('remove', () => client.request('account.remove', { id: account.id }))
              }}
            >
              {sure ? 'Remove: are you sure?' : key ? 'Remove key' : 'Remove account'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** How much of the week an account has left, with a meter, and when it starts again. */
function Week({ left, resets, low, old }: { left: number; resets: string; low: boolean; old: string | null }) {
  const ticks = Math.round(left / 5)
  return (
    <span
      className={styles.week}
      title={`${left}% of this week ${old ? `was left ${old}` : 'is left'}${resets ? `, it ${resets}` : ''}`}
    >
      <span className={styles.weekTop}>
        <span>{old ?? 'This week'}</span>
        <span className={low ? styles.weekLow : styles.weekLeft}>{left}%</span>
        <span>left</span>
        {resets && <span className={styles.weekResets}>{resets}</span>}
      </span>
      <span className={styles.weekMeter} aria-hidden>
        {Array.from({ length: 20 }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the ticks of a meter are its places
          <span key={index} className={index < ticks ? (low ? styles.tickLow : styles.tick) : styles.tickGone} />
        ))}
      </span>
    </span>
  )
}

/** "All Claude Code accounts": what counts for every account of an agent. */
function AgentSettings({
  family,
  settings,
  accounts,
  agent,
  looking,
  maintenance,
  cliProblem,
  onMaintain,
  onCancel,
  onChange,
  onProblem,
}: {
  family: Family
  settings: Settings
  accounts: Account[]
  agent: Agent | null
  /** The CLIs are still being asked where they are. */
  looking: boolean
  maintenance: Agent['maintenance']
  cliProblem: string | undefined
  onMaintain: (action: CliAction) => void
  onCancel: () => Promise<void>
  onChange: (changes: Partial<Settings>) => void
  onProblem: (problem: string | null) => void
}) {
  const name = AGENT_NAMES[family]
  const models = modelsOf(accounts, family)
  // Antigravity has its own row for the effort, as the design draws it.
  const effortRow = family === 'antigravity'
  const chosen = settings.defaults[family]
  const efforts = (models.find((model) => model.id === chosen?.model) ?? models.find((model) => model.isDefault))
    ?.efforts
  const [menu, setMenu] = useState<'model' | 'effort' | null>(null)
  const modelChoice = useRef<HTMLButtonElement>(null)
  const effortChoice = useRef<HTMLButtonElement>(null)
  const custom = settings.cliPaths[family]

  const setDefault = (model: string, effort: Effort | null) =>
    onChange({ defaults: { ...settings.defaults, [family]: { model, effort } } })

  const effortSection = (heading: string | undefined): MenuSection => ({
    key: 'effort',
    heading,
    searched: false,
    rows: [
      {
        key: 'default',
        icon: MODEL_ICONS[family],
        name: 'Model default',
        selected: !chosen?.effort,
        onPick: () => chosen && setDefault(chosen.model, null),
      },
      ...(efforts ?? []).map((effort) => ({
        key: effort,
        icon: MODEL_ICONS[family],
        name: `${effort.charAt(0).toUpperCase()}${effort.slice(1)}`,
        selected: chosen?.effort === effort,
        onPick: () => {
          const model = chosen?.model ?? models.find((each) => each.isDefault)?.id
          if (model) setDefault(model, effort)
        },
      })),
    ],
  })

  const modelSections: MenuSection[] = [
    {
      key: 'models',
      searched: true,
      note: models.length === 0 ? `Sign in to an account of ${name} to see its models` : undefined,
      rows: [
        {
          key: 'default',
          icon: MODEL_ICONS[family],
          name: `${FAMILY_NAMES[family]} default`,
          detail: 'The CLI chooses',
          selected: !chosen,
          onPick: () => onChange({ defaults: withoutDefault(settings, family) }),
        },
        ...models.map((model) => ({
          key: model.id,
          icon: MODEL_ICONS[family],
          name: model.name,
          selected: chosen?.model === model.id,
          onPick: () =>
            setDefault(model.id, chosen?.effort && model.efforts.includes(chosen.effort) ? chosen.effort : null),
        })),
      ],
    },
    ...(!effortRow && chosen && efforts && efforts.length > 0 ? [effortSection('Effort')] : []),
  ]

  const choose = async () => {
    const path = await bridge?.pickProgram(`Choose the program of ${name}`)
    if (!path) return
    onProblem(null)
    onChange({ cliPaths: { ...settings.cliPaths, [family]: path } })
  }

  const program = custom ?? agent?.path ?? null
  const telemetry = family === 'claude' ? telemetryRow(settings, agent) : null
  const aboutTelemetry = useId()
  // The same words as on the page of the accounts, in the place of where the program is.
  const updating = updateNote(agent, maintenance, cliProblem)
  return (
    <>
      <SettingsHeading title={`All ${name} accounts`} />
      <SettingsList>
        <SettingsRow
          name="Model for new tasks"
          detail="You can still change it in each task."
          control={
            <Choice
              ref={modelChoice}
              label={defaultLabel(settings, family, models, !effortRow)}
              open={menu === 'model'}
              onClick={() => setMenu(menu === 'model' ? null : 'model')}
            />
          }
        />
        {effortRow && (
          <SettingsRow
            name="Effort"
            detail="More effort gives better answers, but uses up the plan faster."
            control={
              <Choice
                ref={effortChoice}
                label={effortLabel(settings, family)}
                open={menu === 'effort'}
                onClick={() => setMenu(menu === 'effort' ? null : 'effort')}
              />
            }
          />
        )}
        {family === 'antigravity' && (
          <SettingsRow
            name="Ask before a task uses AI credits"
            detail="AI credits cost money, so a task never uses them by itself."
            control={<FixedValue>Always on</FixedValue>}
          />
        )}
        <SettingsRow
          name={`${name} on this ${(bridge?.platform ?? 'darwin') === 'darwin' ? 'Mac' : 'computer'}`}
          code={program !== null && !updating}
          wrap={!!updating}
          detail={
            updating ? (
              <CliUpdateNote note={updating} />
            ) : program === null ? (
              looking ? (
                'Looking for it…'
              ) : (
                'Not found. Install it, or choose where it is.'
              )
            ) : (
              <>
                {shortPath(program, bridge?.home ?? null)}
                {agent?.version && <span className={styles.version}>, version {agent.version}</span>}
              </>
            )
          }
          control={
            <span className={styles.programButtons}>
              <CliProgramAction agent={agent} maintenance={maintenance} onMaintain={onMaintain} onCancel={onCancel} />
              {custom && (
                <Button
                  look="ghost"
                  disabled={!!maintenance}
                  onClick={() => onChange({ cliPaths: withoutPath(settings, family) })}
                >
                  Use the one Vecdo finds
                </Button>
              )}
              <Button look="secondary" disabled={!!maintenance} onClick={() => void choose()}>
                {program ? 'Choose another' : 'Choose program'}
              </Button>
            </span>
          }
        />
        {family !== 'echo' && (
          <SettingsRow
            name="Automatic CLI updates"
            detail="Once a day, when the agents of that CLI have finished their turn. No restart is needed after it."
            wrap
            control={
              <Toggle
                on={settings.cliAutoUpdate !== false}
                label="Automatic CLI updates"
                onChange={(cliAutoUpdate) => onChange({ cliAutoUpdate })}
              />
            }
          />
        )}
        {telemetry && (
          <SettingsRow
            name="Usage metrics and error reports"
            detail={<span id={aboutTelemetry}>{telemetry.detail}</span>}
            wrap
            control={
              <Toggle
                on={telemetry.on}
                label="Let Claude Code send usage metrics and error reports"
                about={aboutTelemetry}
                disabled={telemetry.fixed}
                onChange={(claudeTelemetry) => onChange({ claudeTelemetry })}
              />
            }
          />
        )}
      </SettingsList>
      {menu === 'model' && (
        <Menu
          anchor={modelChoice}
          align="right"
          search="Search models"
          sections={modelSections}
          onClose={() => setMenu(null)}
        />
      )}
      {menu === 'effort' && (
        <Menu
          anchor={effortChoice}
          align="right"
          search="Search"
          sections={[effortSection(undefined)]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  )
}

/** The chosen programs without the one of `family`, so that Vecdo finds it again. */
function withoutPath(settings: Settings, family: Family): Settings['cliPaths'] {
  const { [family]: _gone, ...rest } = settings.cliPaths
  return rest
}
