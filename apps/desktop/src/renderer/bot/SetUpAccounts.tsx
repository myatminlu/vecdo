import type { EngineClient } from '@vecdo/client'
import { type Account, type BotSettings, FAMILY_NAMES, loginChanged } from '@vecdo/protocol'
import { useContext, useEffect, useRef, useState } from 'react'
import { AGENTS, type AgentFamily } from '../accounts/connecting.ts'
import { lessMotion } from '../appearance/prefs.ts'
import iconDown from '../assets/icon-chevron-down-14.svg'
import iconPlus from '../assets/icon-plus.svg'
import { Connecting, type useConnectFor, useSaidOf } from '../composer/ConnectAccount.tsx'
import { MODEL_LOGOS } from '../composer/ModelMenu.tsx'
import {
  agentColour,
  Button,
  CheckBox,
  Icon,
  logoColour,
  PauseMark,
  StateMark,
  Tile,
  WarnMark,
} from '../parts/parts.tsx'
import { KeyRow } from '../settings/VecdoBotPage.tsx'
import { BOT_NAME } from './plan.ts'
import styles from './SetUp.module.css'
import { type Draft, keysWords, leftText, offeredAccounts, standsOf, timeOf } from './setup.ts'

/** What a step of the setup shows, and how it changes what is chosen. */
export interface Asks {
  accounts: Account[]
  draft: Draft
  /** The percent of every account that stays for the user. */
  keep: number
  now: number
  /** The id of what the step asks, which the button below says too. */
  asks: string
  onChange: (change: Partial<Draft>) => void
}

/** What is left of an account, and beside it why nothing starts on it now: a mark, whose words are in its title. */
export function HowItStands({
  account,
  keep,
  now,
  id,
}: {
  account: Account
  id: string
} & Pick<Asks, 'keep' | 'now'>) {
  const stands = standsOf(account, now)
  const { out, paused, left, careful, again } = stands
  const at = again === null ? null : timeOf(again, now)
  const other = loginChanged(account)
  return (
    <span id={id} className={styles.stands}>
      <span className={styles.detail}>
        {FAMILY_NAMES[account.family]}
        {!out && left !== null && ` · ${stands.old === null ? `${leftText(stands)} left` : leftText(stands, now)}`}
      </span>
      {out ? (
        <WarnMark words={other ? `Signed in as ${other} now` : 'Signed out'} />
      ) : paused ? (
        <PauseMark />
      ) : left === 0 ? (
        <>
          <StateMark is="asks" label={`Nothing is left ${at ? `until ${at}` : 'for now'}`} />
          <span className={styles.again} aria-hidden>
            {at}
          </span>
        </>
      ) : (
        careful !== null &&
        careful < keep && <WarnMark words="What is left is kept for you, so nothing new starts on it" />
      )}
    </span>
  )
}

/** The same as a bar, with the part that stays for the user. */
const Meter = ({ family, left, keep }: Pick<Account, 'family'> & { left: number } & Pick<Asks, 'keep'>) => (
  <span className={styles.meter} title={keep > 0 ? `${keep}% of it stays for you` : undefined} aria-hidden>
    <span className={styles.meterLeft} style={{ width: `${left}%`, background: agentColour(family) }} />
    {keep > 0 && <span className={styles.meterKept} style={{ width: `${keep}%` }} />}
  </span>
)

/**
 * The first step: the accounts that the bot and its tasks may use. One that is not connected or is signed out is brought
 * in right here, and then it is ticked. The API keys, which cost money, are a line of their own below, closed at first.
 */
export function AccountsStep({
  client,
  own,
  keys,
  keysOpen,
  onKeysOpen,
  connects,
  onLeave,
  accounts,
  draft,
  keep,
  now,
  asks,
  onChange,
}: Asks & {
  client: EngineClient
  own: BotSettings | null | undefined
  /** The API keys that there are, none where the engine does not know them for the bot. */
  keys: Account[]
  keysOpen: boolean
  onKeysOpen: (open: boolean) => void
  connects: ReturnType<typeof useConnectFor>
  /** Closes the dialog, because another page has what helps. */
  onLeave: () => void
}) {
  const connecting = useContext(Connecting)
  const { waits, connect, line } = connects
  /** The user asked for more accounts than there are. */
  const [more, setMore] = useState(false)

  const offered = offeredAccounts(accounts, draft.logins)
  const signedIn = offered.filter((account) => !standsOf(account, now).out)
  const ticked = signedIn.filter(({ id }) => draft.logins.includes(id)).length
  const has = (family: Account['family'], among = offered) => among.some((account) => account.family === family)
  // Without Claude the bot cannot work, so then every agent that is missing is offered at once, that one first.
  const lacks = !has('claude')
  const offers = AGENTS.filter((family) => {
    if (lacks) return !has(family)
    // Antigravity has one login for the whole computer, so there is never another one beside it.
    return more && !(family === 'antigravity' && has(family))
  })
  const tick = (id: string, on: boolean) =>
    onChange({ logins: on ? [...draft.logins, id] : draft.logins.filter((one) => one !== id) })
  const all = signedIn.map(({ id }) => id)
  const tickAll = () => onChange({ logins: ticked === all.length ? [] : [...new Set([...draft.logins, ...all])] })
  const offering = offers.length > 0 && (
    <Offers families={offers} needs={lacks ? 'claude' : null} asked={more} waits={waits} onConnect={connect} />
  )
  return (
    <>
      <div className={styles.asks}>
        <h3 id={asks} className={styles.question}>
          Which accounts may it use?
        </h3>
        {all.length > 0 && (
          <span className={styles.count}>
            {ticked} of {all.length}
            {all.length > 3 ? (
              <>
                {' · '}
                <button type="button" className={styles.link} onClick={tickAll}>
                  {ticked === all.length ? 'Untick all' : 'Tick all'}
                </button>
              </>
            ) : (
              ' ticked'
            )}
          </span>
        )}
      </div>
      <div className={styles.card}>
        {lacks && offering}
        {offered.length > 0 && (
          <div className={`${styles.rows} ${offered.length > 5 ? styles.long : ''}`}>
            {offered.map((account) => (
              <AccountRow
                key={account.id}
                {...{ account, keep, now, waits }}
                on={draft.logins.includes(account.id)}
                needed={account.family === 'claude' && !has('claude', signedIn)}
                onTick={(on) => tick(account.id, on)}
                onSignIn={() => connect(account.family as AgentFamily, account)}
                onOther={() => {
                  onLeave()
                  connecting?.openAccounts(false)
                }}
              />
            ))}
          </div>
        )}
        {!lacks && offering}
        {!lacks && !more && (
          <button type="button" className={styles.more} data-shows onClick={() => setMore(true)}>
            <span className={styles.logo}>
              <Icon src={iconPlus} />
            </span>
            Connect an account…
          </button>
        )}
      </div>
      <div className={styles.connects}>{line}</div>
      {keep > 0 && (
        <p className={styles.kept}>
          <span className={styles.swatch} aria-hidden />
          {keep}% of each account stays for you. Below that it starts nothing new.
        </p>
      )}
      {keys.length > 0 && (
        <KeysPart {...{ client, keys, accounts, draft, own, onChange }} open={keysOpen} onOpen={onKeysOpen} />
      )}
    </>
  )
}

/** The agents that an account can be connected of, each with what that account has to be. */
function Offers({
  families,
  needs,
  asked,
  waits,
  onConnect,
}: {
  families: AgentFamily[]
  /** The one without which the bot cannot work. */
  needs: AgentFamily | null
  /** The user pressed "Connect an account…", which is gone now. */
  asked: boolean
  waits: boolean
  onConnect: (family: AgentFamily) => void
}) {
  const saidOf = useSaidOf(useContext(Connecting))
  const first = useRef<HTMLButtonElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when they come in its place at the end of the list
  useEffect(() => {
    if (asked) first.current?.focus()
  }, [])
  return families.map((family, at) => (
    <div key={family} className={styles.row}>
      <span className={styles.logo}>
        <Icon src={MODEL_LOGOS[family] ?? ''} size={20} colour={logoColour(family)} />
      </span>
      <span className={styles.text}>
        <span className={styles.name}>
          {FAMILY_NAMES[family]}
          {family === needs && <span className={styles.needed}> · the bot itself needs this one</span>}
        </span>
        <span className={styles.says}>{saidOf(family).filter(Boolean).join('. ')}</span>
      </span>
      <Button
        ref={at === 0 ? first : undefined}
        look={family === needs ? 'primary' : 'secondary'}
        disabled={waits}
        aria-label={`Connect ${FAMILY_NAMES[family]}`}
        data-begin={family === needs || undefined}
        onClick={() => onConnect(family)}
      >
        Connect
      </Button>
    </div>
  ))
}

/** An account with its tick. One that nobody is signed in to has a button for that, and its tick only to be taken off. */
function AccountRow({
  account,
  on,
  keep,
  now,
  needed,
  waits,
  onTick,
  onSignIn,
  onOther,
}: {
  account: Account
  on: boolean
  /** The bot itself cannot work before somebody is signed in to one like this. */
  needed: boolean
  waits: boolean
  onTick: (on: boolean) => void
  onSignIn: () => void
  /** Somebody else is signed in to it now, which Accounts asks about. */
  onOther: () => void
} & Pick<Asks, 'keep' | 'now'>) {
  const id = `set-up-${account.id}`
  const { out, paused, left } = standsOf(account, now)
  const isOther = loginChanged(account) !== null
  const ticks = !out || on
  const inside = (
    <>
      <Tile name={account.label} family={account.family} size="medium" />
      <span className={styles.text}>
        <span className={styles.name}>{account.label}</span>
        <HowItStands {...{ account, keep, now }} id={`${id}-stands`} />
      </span>
      {out ? (
        <Button
          look={needed && !isOther ? 'primary' : 'secondary'}
          disabled={waits}
          aria-label={isOther ? undefined : `Sign in to ${account.label}`}
          data-begin={needed || undefined}
          onClick={isOther ? onOther : onSignIn}
        >
          {isOther ? 'Open Accounts' : 'Sign in'}
        </Button>
      ) : (
        !paused && left !== null && <Meter family={account.family} left={left} keep={keep} />
      )}
      {ticks && (
        <CheckBox
          id={id}
          checked={on}
          label={`${BOT_NAME} may use ${account.label}`}
          about={`${id}-stands`}
          onChange={onTick}
        />
      )}
    </>
  )
  if (!ticks) return <div className={styles.row}>{inside}</div>
  return (
    <label className={styles.tickRow} htmlFor={id}>
      {inside}
    </label>
  )
}

/** The API keys for its tasks. None is ticked beforehand, because they cost money, and each says how far it goes. */
function KeysPart({
  client,
  own,
  keys,
  accounts,
  draft,
  open,
  onOpen,
  onChange,
}: {
  client: EngineClient
  own: BotSettings | null | undefined
  keys: Account[]
  open: boolean
  onOpen: (open: boolean) => void
} & Pick<Asks, 'accounts' | 'draft' | 'onChange'>) {
  /** The key whose budget the user sets right in its row. */
  const [budgeting, setBudgeting] = useState<string | null>(null)
  const inside = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open) inside.current?.scrollIntoView({ block: 'nearest', behavior: lessMotion() ? 'auto' : 'smooth' })
  }, [open])
  return (
    <div className={styles.card}>
      <button type="button" className={styles.fold} aria-expanded={open} data-shows onClick={() => onOpen(!open)}>
        <span className={styles.foldName}>API keys</span>
        <span className={styles.foldValue}>{keysWords(draft, accounts)}</span>
        <Icon src={iconDown} size={14} className={styles.foldArrow} />
      </button>
      {open && (
        <div ref={inside} className={styles.folded}>
          <div className={styles.keys}>
            {keys.map((key) => (
              <KeyRow
                key={key.id}
                account={key}
                ticked={draft.keys.includes(key.id)}
                client={client}
                budgeting={budgeting === key.id}
                onBudget={(opens) => setBudgeting(opens ? key.id : null)}
                onTick={(on) =>
                  onChange({ keys: on ? [...draft.keys, key.id] : draft.keys.filter((id) => id !== key.id) })
                }
              />
            ))}
          </div>
          <p className={styles.keysNote}>
            A ticked account always comes first. A task gets an API key only when you write so to the bot
            {own?.keysAtLimit ? ', or by itself once no account is left, as you set it in Settings.' : '.'}
          </p>
        </div>
      )}
    </div>
  )
}
