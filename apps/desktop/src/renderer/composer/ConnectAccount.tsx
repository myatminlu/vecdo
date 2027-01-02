import type { EngineClient } from '@vecdo/client'
import { type Account, AGENT_NAMES, type Agent, FAMILY_NAMES, type Family, loginChanged } from '@vecdo/protocol'
import {
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react'
import {
  AGENTS,
  type AgentFamily,
  type Connect,
  connectAccount,
  connectAgain,
  dropConnect,
  takesOwnLogin,
  useConnect,
} from '../accounts/connecting.ts'
import { SigningIn, Since } from '../accounts/SigningIn.tsx'
import {
  cancelSignIn,
  type FailedSignIn,
  forgetFailed,
  NEEDS,
  type SignIn,
  signInTo,
  useFailedSignIns,
  useSignIns,
} from '../accounts/sign-ins.ts'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconRemove from '../assets/icon-close-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconKey from '../assets/icon-key.svg'
import { bridge } from '../engine.ts'
import { INSTALL_PAGES } from '../first-launch/plan.ts'
import { Menu, type MenuRow, type MenuSection } from '../parts/Menu.tsx'
import { Button, Icon, logoColour, Tile } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './ConnectAccount.module.css'
import { noAccount, signedOut } from './choice.ts'
import { MODEL_LOGOS } from './ModelMenu.tsx'
import type { OwnChoice } from './OwnMenu.tsx'

/** What every message box of the window connects an account with. */
export interface ConnectWith {
  client: EngineClient
  accounts: Account[]
  /** Opens Accounts, with Add an account for `adding`, like for an API key. What is written stays. */
  openAccounts: (adding: boolean) => void
}

/** `null` where the screens around a box connect none, like in a test of one. */
export const Connecting = createContext<ConnectWith | null>(null)

type Only = OwnChoice['only']

const isUnderWay = ({ step }: Connect) => step !== 'failed' && step !== 'done'

/** What this window connects now, as a box shows it, and the sign-in of it or of another screen, like of the setup. */
interface Now {
  connect: Connect | null
  signIn: SignIn | undefined
  /** The sign-in that did not work, while no other one runs. */
  failed: FailedSignIn | undefined
  account: Account | undefined
  /** What the window connects for another agent than the one of the box, and what the next connect of the box stops. */
  beside: string | null
}

function useNow(connecting: ConnectWith | null, only: Only | undefined): Now {
  const running = useConnect(connecting?.client ?? null)
  const signIns = useSignIns(connecting?.client ?? null)
  const failures = useFailedSignIns(connecting?.accounts ?? [])
  // The message of a box for one agent only does not wait for an account that it cannot use.
  const isOurs = (family: Family | undefined) => family !== undefined && (!only || family === only.family)
  // Why its sign-in did not work is no more, like after a new one in Accounts: then that one stands here.
  const isOver = running?.step === 'failed' && running.problem === null && !failures.some(({ id }) => id === running.id)
  const connect = running && isOurs(running.family) && !isOver ? running : null
  // One of another screen: the engine says which account it has, which can be another one than its own id.
  const accountOf = ({ account }: SignIn | FailedSignIn) => connecting?.accounts.find(({ id }) => id === account)
  const isHere = (one: SignIn | FailedSignIn) => (connect ? one.id === connect.id : isOurs(accountOf(one)?.family))
  const signIn = signIns.findLast(isHere)
  const failed = signIn ? undefined : failures.findLast(isHere)
  const shown = signIn ?? failed
  return {
    ...{ connect, signIn, failed, account: shown && accountOf(shown) },
    beside: running && !connect && isUnderWay(running) ? running.name : null,
  }
}

/**
 * Connects an account in the message box itself, as the owner asked on 2026-12-28: who has none yet sees no models that
 * nobody can run, but the agents that they can sign in to, and what they wrote waits meanwhile and is never sent by
 * itself. An account that is only paused or has nothing left is there, and so is the menu of models then.
 */
export function useConnectHere({
  asks,
  only,
  written,
  focus,
  onConnected,
}: {
  /** The box shows an account and has none now. */
  asks: boolean
  /** The one agent whose accounts work here, and why not the others, like for Vecdo Bot itself. */
  only: Only | undefined
  /** There are words in the box. */
  written: boolean
  /** Gives the keys back to the words. */
  focus: () => void
  /** The account that was connected here can be used, and the screen has not chosen it by itself, like in a task. */
  onConnected: (account: Account) => void
}): {
  /** Whether an account has to be connected before anybody can work on the words. */
  missing: boolean
  /** Opens the menu, like "/model". */
  open: () => void
  /** Send, while none is there: opens the menu, or says that the message waits for the sign-in that runs. */
  send: () => void
  /** In the place of the account and the model. */
  button: ReactNode
  /** Over the controls: how far it is. */
  strip: ReactNode
} {
  const connecting = useContext(Connecting)
  const accounts = (connecting?.accounts ?? []).filter(
    ({ family, kind }) => !only || (family === only.family && kind === 'login'),
  )
  const missing = asks && connecting ? noAccount(accounts) : null
  const now = useNow(connecting, only)
  const { connect } = now
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [nudges, setNudges] = useState(0)
  /** The connect that was begun or tried again in this box, by its id. */
  const began = useRef<string | null>(null)
  const onBegin = (id: string) => {
    began.current = id
    setNudges(0)
  }

  useEffect(() => {
    if (missing) return
    setOpen(false)
    setNudges(0)
  }, [missing])

  const connected = useEffectEvent(() => {
    if (connect?.step !== 'done' || connect.id !== began.current) return
    const account = connecting?.accounts.find(({ id }) => id === connect.account)
    if (!account || noAccount([account])) return
    began.current = null
    if (asks) onConnected(account)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: once it is done and the window has the account, in any order
  useEffect(() => connected(), [connect, connecting?.accounts])

  // The buttons and the field of the line go with it: the keys must not be lost then.
  const done = connect?.step === 'done'
  const gone = useEffectEvent(() => {
    if (!document.activeElement || document.activeElement === document.body) focus()
  })
  useEffect(() => {
    if (done) gone()
  }, [done])

  const waits = connect ? isUnderWay(connect) : now.signIn !== undefined
  const out = missing === 'out' ? signedOut(accounts) : []
  return {
    missing: missing !== null,
    open: () => setOpen(true),
    send: () => (waits ? setNudges(nudges + 1) : setOpen(true)),
    button: missing && (
      <>
        <ConnectButton ref={button} out={out} only={only} open={open} onClick={() => setOpen(!open)} />
        {open && (
          <ConnectMenu
            anchor={button}
            out={out}
            only={only}
            written={written}
            stops={now.beside}
            onBegin={onBegin}
            onClose={() => {
              setOpen(false)
              focus()
            }}
          />
        )}
      </>
    ),
    // It is there before it says something, so that a screen reader hears what comes into it.
    strip: connecting && (missing || (done && !asks)) && (
      <div className={styles.strip} role="status">
        <Steps {...{ connecting, now, missing: missing !== null, written, nudges, onBegin, onFree: focus }} />
      </div>
    ),
  }
}

/**
 * Connects an account for a screen that lists the accounts itself, like the setup of Vecdo Bot, with the same line for how
 * far it is. `onConnected`: one that was on its way while the screen was there can be used now.
 */
export function useConnectFor(onConnected: (id: string) => void): {
  /** One is on its way, so the screen waits for it. */
  waits: boolean
  connect: (family: AgentFamily, again?: Account) => void
  /** How far it is. It is there before it says something, so that a screen reader hears what comes into it. */
  line: ReactNode
} {
  const connecting = useContext(Connecting)
  const now = useNow(connecting, undefined)
  const { connect, signIn } = now
  const awaited = useRef<string | null>(null)
  const looks = useEffectEvent(() => {
    if (connect && isUnderWay(connect)) awaited.current = connect.id
    if (connect?.step !== 'done' || connect.id !== awaited.current) return
    const account = connecting?.accounts.find(({ id }) => id === connect.account)
    if (!account?.info?.signedIn) return
    awaited.current = null
    onConnected(account.id)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: once it is done and the window has the account, in any order
  useEffect(() => looks(), [connect, connecting?.accounts])
  const nothing = () => {}
  return {
    waits: connect ? isUnderWay(connect) : signIn !== undefined,
    connect: (family, again) => {
      if (connecting) connectAccount(connecting.client, connecting.accounts, family, again)
    },
    line: (
      <div className={styles.strip} role="status">
        {connecting && (connect || signIn) && (
          <Steps
            {...{ connecting, now, missing: true, written: false, nudges: 0, onBegin: nothing, onFree: nothing }}
          />
        )}
      </div>
    ),
  }
}

const Logo = ({ family }: { family: Family }) => (
  <Icon src={MODEL_LOGOS[family] ?? ''} size={14} colour={logoColour(family)} />
)

/** That there is no account, with the agents that one can be connected of, or whose account is signed out. */
function ConnectButton({
  ref,
  out,
  only,
  open,
  onClick,
}: {
  ref: Ref<HTMLButtonElement>
  /** The accounts that are signed out, when there are some. */
  out: Account[]
  only: Only | undefined
  open: boolean
  onClick: () => void
}) {
  const [first] = out
  return (
    <button
      ref={ref}
      type="button"
      className={styles.button}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={onClick}
    >
      {first ? (
        <>
          <Tile name={first.label} family={first.family} />
          <span className={styles.name}>{out.length === 1 ? first.label : `${out.length} accounts`}</span>
          <span className={styles.out}>Signed out</span>
        </>
      ) : (
        <>
          <span className={styles.logos}>
            {AGENTS.filter((family) => !only || family === only.family).map((family) => (
              <Logo key={family} family={family} />
            ))}
          </span>
          <span className={styles.name}>Connect an account</span>
        </>
      )}
      <Icon src={iconChevronDown} size={12} />
    </button>
  )
}

/** What is said of an agent before an account of it is connected: who is signed in to it here already, or what it needs. */
export function useSaidOf(connecting: ConnectWith | null): (family: AgentFamily) => (string | false | undefined)[] {
  const client = connecting?.client
  /** The CLIs of this computer and who is signed in there, `null` until they answered. */
  const [agents, setAgents] = useState<Agent[] | null>(null)
  useEffect(() => {
    let gone = false
    client?.request('agent.list', {}).then(
      (found) => !gone && setAgents(found),
      () => {}, // the rows say what the account has to be, and the sign-in itself what is wrong
    )
    return () => {
      gone = true
    }
  }, [client])
  return (family) => {
    const agent = agents?.find((one) => one.family === family)
    const login = takesOwnLogin(connecting?.accounts ?? [], family) ? agent?.defaultLogin : null
    return login?.signedIn
      ? [`Signed in on this computer${login.plan ? `, ${login.plan} plan` : ''}. One click, and it is ready`]
      : [NEEDS[family], agent && !agent.path && `Vecdo installs ${AGENT_NAMES[family]} first`]
  }
}

/**
 * In the place of the menu of models: the accounts that are signed out, and the agents that one can be connected of, each
 * with what its account has to be. The sign-in is the one of its CLI, in the browser, and `Steps` says how far it is.
 */
function ConnectMenu({
  anchor,
  out,
  only,
  written,
  stops,
  onBegin,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  /** The accounts that are signed out, when there are some. */
  out: Account[]
  only: Only | undefined
  written: boolean
  /** What a press here stops, by its name, because a window connects one account at a time and this box shows no other. */
  stops: string | null
  /** An account is connected from here, by the id of the connect. */
  onBegin: (id: string) => void
  onClose: () => void
}) {
  const connecting = useContext(Connecting)
  const saidOf = useSaidOf(connecting)
  if (!connecting) return null
  const { accounts, openAccounts } = connecting
  const connect = (family: AgentFamily, again?: Account) =>
    onBegin(connectAccount(connecting.client, accounts, family, again))
  const noteOf = (...parts: (string | null | false | undefined)[]) =>
    [...parts, stops && `Stops connecting ${stops}`].filter(Boolean).join('. ') || undefined

  const outRow = (account: Account): MenuRow => {
    const other = loginChanged(account)
    return {
      key: account.id,
      lead: <Tile name={account.label} family={account.family} />,
      name: account.label,
      // Whether to go on with that one is a question that Accounts asks.
      note: other ? `Signed in as ${other} now. Open Accounts to choose` : noteOf(account.email),
      onPick: () => (other ? openAccounts(false) : connect(account.family as AgentFamily, account)),
    }
  }
  const agentRow = (family: AgentFamily): MenuRow => {
    const row = { key: family, icon: MODEL_LOGOS[family], iconColour: logoColour(family), name: FAMILY_NAMES[family] }
    if (only && only.family !== family) return { ...row, disabled: true, note: only.why }
    return { ...row, note: noteOf(...saidOf(family)), onPick: () => connect(family) }
  }
  // Antigravity has one login for the whole computer, so there is never another one beside it.
  const offered = AGENTS.filter((family) => family !== 'antigravity' || !out.some((a) => a.family === family))
  const sections: MenuSection[] = [
    ...(out.length > 0 ? [{ key: 'out', heading: 'Sign in again', searched: false, rows: out.map(outRow) }] : []),
    {
      key: 'agents',
      heading:
        out.length > 0
          ? 'Or connect another account'
          : only
            ? 'Connect an account. Then tick it in Settings › Vecdo Bot.'
            : written
              ? 'Connect an account to send your message. It stays in the box.'
              : 'Connect an account that you have. One is enough.',
      searched: false,
      rows: offered.map(agentRow),
    },
  ]
  if (!only)
    sections.push({
      key: 'key',
      searched: false,
      rows: [{ key: 'key', icon: iconKey, name: 'Use an API key…', onPick: () => openAccounts(true) }],
    })
  return <Menu anchor={anchor} width={340} sections={sections} onClose={onClose} />
}

/**
 * How far the account is that the boxes of this window connect, with the way out at every step, and that what is written
 * stays. A sign-in that was begun on another screen, like in the setup, stands here too, also when it did not work.
 */
function Steps({
  connecting: { client, accounts },
  now: { connect, signIn, failed, account },
  missing,
  written,
  nudges,
  onBegin,
  onFree,
}: {
  connecting: ConnectWith
  now: Now
  missing: boolean
  written: boolean
  /** So often Send was pressed meanwhile: the line jumps and says that nothing was sent. */
  nudges: number
  /** It was tried again here, so this box gets the account. */
  onBegin: (id: string) => void
  /** What was pressed here goes with the line: the keys go back to the words. */
  onFree: () => void
}) {
  // The second press of a double click on "Try again" does not cancel what the first one began.
  const meant = useMeant(`${connect?.step} ${connect?.since} ${failed?.at}`)
  const family = connect?.family ?? account?.family
  if (!family) return null
  const name = connect?.name ?? account?.label ?? FAMILY_NAMES[family]
  const again = () => {
    const other = signIn ?? failed
    if (connect) {
      connectAgain(client, accounts)
      onBegin(connect.id)
    } else if (other && account && other.method === 'account.login') {
      // From then on it is one of this box.
      cancelSignIn(client, other.id)
      onBegin(connectAccount(client, accounts, family as AgentFamily, account))
    } else if (other && account) void signInTo(client, account, other.method).catch(() => {})
  }
  const drop = () => {
    if (connect) dropConnect(client)
    else if (signIn) cancelSignIn(client, signIn.id)
    if (failed) forgetFailed(failed.account)
    onFree()
  }
  const step = connect?.step ?? (signIn ? 'waits' : 'failed')
  if (step === 'done')
    return (
      <div className={styles.line}>
        <Icon src={iconDone} size={12} colour="var(--status-done)" />
        <p className={styles.words}>
          <strong className={styles.strong}>{name} is connected.</strong>{' '}
          {written && !missing && 'Your message is ready to send.'}
        </p>
      </div>
    )
  // An account is there meanwhile, like one of another window.
  if (!missing) return null
  const page = connect?.missing ? INSTALL_PAGES[family] : undefined
  return (
    <div className={styles.line} data-nudged={nudges > 0 ? nudges % 2 : undefined}>
      <span className={styles.logo}>
        <Logo family={family} />
      </span>
      <div className={styles.words}>
        {step === 'waits' && signIn ? (
          <SigningIn client={client} signIn={signIn} family={family} onAgain={again} onCancel={drop} />
        ) : (
          <div className={styles.row}>
            {step === 'failed' ? (
              <p className={styles.text} role="alert">
                <strong className={styles.strong}>{name} is not connected.</strong> {connect?.problem ?? failed?.why}
              </p>
            ) : step === 'installs' ? (
              <p className={styles.text}>
                <strong className={styles.strong}>
                  Installing {AGENT_NAMES[family]}, <Since at={connect?.since ?? 0} />.
                </strong>{' '}
                It can take a few minutes. Then your browser opens for the sign-in.
              </p>
            ) : (
              <p className={styles.text}>
                <strong className={styles.strong}>Connecting {name}…</strong>
              </p>
            )}
            <span ref={meant} className={styles.buttons}>
              {step === 'failed' && page && (
                <Button look="ghost" onClick={() => void bridge?.open(page)}>
                  Installation help
                </Button>
              )}
              {step === 'failed' ? (
                <>
                  <Button look="secondary" onClick={again}>
                    Try again
                  </Button>
                  <button type="button" className={styles.close} aria-label="Close" onClick={drop}>
                    <Icon src={iconRemove} size={12} />
                  </button>
                </>
              ) : (
                <Button look="secondary" onClick={drop}>
                  Cancel
                </Button>
              )}
            </span>
          </div>
        )}
        {written && (
          <p className={styles.stays}>
            {nudges > 0
              ? `Not sent yet. Your message waits here until ${name} is connected.`
              : 'Your message stays here.'}
          </p>
        )}
      </div>
    </div>
  )
}
