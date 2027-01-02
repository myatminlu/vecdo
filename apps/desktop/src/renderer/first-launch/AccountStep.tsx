import type { EngineClient } from '@vecdo/client'
import { type Account, AGENT_NAMES, FAMILY_NAMES } from '@vecdo/protocol'
import { useState } from 'react'
import { AddAccount, type Kind } from '../accounts/AddAccount.tsx'
import {
  AGENTS,
  type AgentFamily,
  type Connect,
  connectAccount,
  connectAgain,
  dropConnect,
  useConnect,
} from '../accounts/connecting.ts'
import { SignInCode, Since } from '../accounts/SigningIn.tsx'
import {
  codeHelp,
  type FailedSignIn,
  forgetFailed,
  type SignIn,
  useFailedSignIns,
  useSignIns,
} from '../accounts/sign-ins.ts'
import iconKey from '../assets/icon-key.svg'
import iconPlus from '../assets/icon-plus.svg'
import { MODEL_LOGOS } from '../composer/ModelMenu.tsx'
import { bridge } from '../engine.ts'
import { Button, CheckBox, Icon, logoColour, StateMark } from '../parts/parts.tsx'
import styles from './FirstLaunch.module.css'
import { INSTALL_PAGES, reservedLocalFamilies } from './plan.ts'
import { Box, Screen, Way } from './Screen.tsx'
import type { Here } from './useHere.ts'

/** What people know the account by, what it has to be, and what it costs, in the words of who never used an agent. */
export const ACCOUNTS: Record<AgentFamily, { name: string; needs: string; costs: string }> = {
  claude: { name: 'Claude', needs: 'Needs a paid plan, like Pro or Max.', costs: 'Paid plan' },
  codex: { name: 'ChatGPT', needs: 'Best with a paid plan. A free one is limited.', costs: 'Free or paid' },
  antigravity: {
    name: 'Google',
    needs: 'A free personal account works. 18 or older, not in every country.',
    costs: 'Free',
  },
}

const Logo = ({ family, size = 26 }: { family: AgentFamily; size?: number }) => (
  <Icon src={MODEL_LOGOS[family] ?? ''} size={size} colour={logoColour(family)} />
)
const isAgent = (family: string): family is AgentFamily => AGENTS.some((one) => one === family)

/** What somebody has who is connected, like "Max plan", and what Vecdo calls it from then on. */
function detailOf(family: AgentFamily, plan: string | null | undefined): string {
  const called = AGENT_NAMES[family].startsWith(ACCOUNTS[family].name) ? null : `Vecdo calls it ${AGENT_NAMES[family]}`
  return [plan ? `${plan} plan` : 'Signed in', called].filter(Boolean).join('. ')
}

/**
 * The first question: an account that the user has. Pressing one installs what its agent needs and opens its sign-in in
 * the browser, where they sign in themselves. While something installs they go on with the next question. Nobody gets
 * past this one for good without an account, because nothing works without one, but looking around is offered to who
 * has none.
 */
export function AccountStep({
  client,
  here,
  onBegin,
  onNext,
  onLook,
}: {
  client: EngineClient
  here: Here
  /** The user begins to connect one: what has to be there for the first task may come now, too. */
  onBegin: () => void
  onNext: () => void
  onLook: () => void
}) {
  const connect = useConnect(client)
  const signIn = useSignIns(client).findLast(({ id }) => id === connect?.id)
  // Also one of a connection to the engine that is gone, with which its connect went.
  const failed = useFailedSignIns(here.all).findLast(({ id }) => !connect || id === connect.id)
  const problem = problemOf(connect, failed, here.all)
  /** They have none of these, or one said no to their account. */
  const [says, setSays] = useState<'none' | AgentFamily | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const [adding, setAdding] = useState<Kind | null>(null)

  const begin = (family: AgentFamily) => {
    setSays(null)
    setCancelled(false)
    onBegin()
    connectAccount(client, here.all, family)
  }
  const drop = () => {
    if (failed) forgetFailed(failed.account)
    dropConnect(client)
  }
  const cancel = () => {
    drop()
    setCancelled(true)
  }
  const had = [...here.logins, ...here.accounts].map(({ family }) => family)
  const others = (but?: AgentFamily) => AGENTS.filter((family) => family !== but && !had.includes(family))
  const dialog = adding && (
    <AddAccount
      state={{ client }}
      start={adding}
      reserved={reservedLocalFamilies(here.logins)}
      onAdded={here.refresh}
      onClose={() => {
        setAdding(null)
        here.refresh()
      }}
    />
  )

  if (connect && connect.step !== 'done' && connect.step !== 'failed')
    return (
      <Connecting
        {...{ client, connect, signIn, onNext }}
        onAgain={() => connectAgain(client, here.all)}
        onCancel={cancel}
        onRefused={() => {
          drop()
          setSays(connect.family)
        }}
      />
    )
  if (problem)
    return (
      <Failed
        {...problem}
        others={others(problem.family)}
        onAgain={() => {
          onBegin()
          if (connect) connectAgain(client, here.all)
          else connectAccount(client, here.all, problem.family)
        }}
        onPick={begin}
        onBack={drop}
      />
    )
  if (says && says !== 'none')
    return (
      <Screen
        is={`refused ${says}`}
        title="Take another account"
        text="One of these is enough."
        onBack={() => setSays(null)}
        beside={
          <Button look="ghost" onClick={() => begin(says)}>
            Try {ACCOUNTS[says].name} again
          </Button>
        }
      >
        <Box icon={<StateMark is="failed" />} warn>
          <b>{ACCOUNTS[says].name} said no to this account.</b> {ACCOUNTS[says].needs} Nothing was changed.
        </Box>
        <Cards families={others(says)} onPick={begin} />
      </Screen>
    )
  if (says === 'none')
    return (
      <>
        <Screen
          is="none"
          title="No account yet?"
          text="Vecdo needs one of these to work. The quickest without paying is a Google account."
          onBack={() => setSays(null)}
          over={
            <p className={styles.note}>
              Only want to look?{' '}
              <button type="button" className={styles.link} onClick={onLook}>
                Look around without one
              </button>
            </p>
          }
        >
          <Cards families={['antigravity']} onPick={begin} />
          <button type="button" className={styles.card} onClick={() => setAdding('key')}>
            <span className={styles.lead}>
              <Icon src={iconKey} size={22} />
            </span>
            <span className={styles.words}>
              <span className={styles.name}>Use an API key</span>
              <span className={styles.small}>For people who have one. It is paid by use.</span>
            </span>
          </button>
        </Screen>
        {dialog}
      </>
    )
  if (had.length > 0)
    return (
      <>
        <Connected here={here} others={others()} onPick={begin} onAdd={() => setAdding('claude')} onNext={onNext} />
        {dialog}
      </>
    )
  return (
    <Screen
      is="choose"
      title="Which account do you have?"
      text="Vecdo lets an AI do the work, with an account that you already have. One is enough."
      beside={
        <Button look="ghost" onClick={() => setSays('none')}>
          I have none of these
        </Button>
      }
      over={
        here.problem && (
          <p className={styles.note} role="alert">
            Vecdo could not look at all that is on this computer: {here.problem}{' '}
            <button type="button" className={styles.link} onClick={here.again}>
              Look again
            </button>
          </p>
        )
      }
    >
      {cancelled && (
        <p className={styles.note} role="status">
          Cancelled. Nothing was changed.
        </p>
      )}
      <Cards families={AGENTS} onPick={begin} />
    </Screen>
  )
}

/** The accounts that one can continue with. */
const Cards = ({ families, onPick }: { families: readonly AgentFamily[]; onPick: (family: AgentFamily) => void }) =>
  families.map((family) => (
    <button key={family} type="button" className={styles.card} onClick={() => onPick(family)}>
      <Logo family={family} />
      <span className={styles.words}>
        <span className={styles.name}>Continue with {ACCOUNTS[family].name}</span>
        <span className={styles.small}>{ACCOUNTS[family].needs}</span>
      </span>
      <span className={styles.tag}>{ACCOUNTS[family].costs}</span>
    </button>
  ))

/** Its agent is installed, or the browser is open for the sign-in. */
function Connecting({
  client,
  connect: { family, step, since },
  signIn,
  onAgain,
  onCancel,
  onRefused,
  onNext,
}: {
  client: EngineClient
  connect: Connect
  signIn: SignIn | undefined
  onAgain: () => void
  onCancel: () => void
  onRefused: () => void
  onNext: () => void
}) {
  const { name } = ACCOUNTS[family]
  const code = signIn?.answer && signIn.answer.by !== 'browser' ? signIn.answer : null
  if (step !== 'waits' || !signIn)
    return (
      <Screen
        is={`installs ${family}`}
        title={`Connect ${name}`}
        text="Nothing waits for this. Go on, it comes by itself."
        beside={
          <Button look="ghost" onClick={onCancel}>
            Cancel
          </Button>
        }
        main={{ label: 'Go on meanwhile', onPress: onNext }}
      >
        <Box icon={<StateMark is="works" />}>
          {step === 'installs' ? (
            <>
              <b>
                Vecdo is installing what {name} needs, <Since at={since} />.
              </b>{' '}
              It can take a few minutes. Your browser opens by itself after that, and you sign in there.
            </>
          ) : (
            <>
              <b>Looking at what {name} needs…</b> Your browser opens by itself after that, and you sign in there.
            </>
          )}
        </Box>
      </Screen>
    )
  return (
    <Screen
      is={`waits ${family} ${since}`}
      title={`Connect ${name}`}
      text="The sign-in is in your browser. Vecdo never sees your password."
      beside={
        <Button look="ghost" onClick={onCancel}>
          Cancel
        </Button>
      }
    >
      <Box icon={<Logo family={family} size={18} />}>
        {code ? (
          <>
            <b>
              {code.by === 'device' ? 'Enter this code in your browser.' : 'Paste the code from your browser here.'}
            </b>{' '}
            {codeHelp(code)}
          </>
        ) : (
          <>
            <b>Your browser is open. Sign in there.</b> Come back here when it says that you are done.{' '}
            <Since at={signIn.since} />
          </>
        )}
        <div className={styles.buttons}>
          <Button look="secondary" onClick={onAgain}>
            Open it again
          </Button>
          <Button look="secondary" onClick={onRefused}>
            It says no to my account
          </Button>
        </div>
      </Box>
      <SignInCode client={client} signIn={signIn} />
      <p className={styles.note}>{ACCOUNTS[family].needs}</p>
    </Screen>
  )
}

/** What did not work, `null` when nothing went wrong. */
interface Problem {
  family: AgentFamily
  at: number
  why: string
  /** Its agent is not on this computer. */
  missing: boolean
}

function problemOf(connect: Connect | null, failed: FailedSignIn | undefined, accounts: Account[]): Problem | null {
  if (connect) {
    const { family, since, step, problem, missing } = connect
    return step === 'failed' ? { family, at: since, why: problem ?? failed?.why ?? 'It did not work.', missing } : null
  }
  const family = failed && accounts.find(({ id }) => id === failed.account)?.family
  return family && isAgent(family) ? { family, at: failed.at, why: failed.why, missing: false } : null
}

/** Its agent did not install, or nobody was signed in: why, and the others, of which one is enough. */
function Failed({
  family,
  at,
  why,
  missing,
  others,
  onAgain,
  onPick,
  onBack,
}: Problem & {
  others: readonly AgentFamily[]
  onAgain: () => void
  onPick: (family: AgentFamily) => void
  onBack: () => void
}) {
  const { name, needs } = ACCOUNTS[family]
  const page = missing ? INSTALL_PAGES[family] : undefined
  return (
    <Screen
      is={`failed ${family} ${at}`}
      title={`${name} is not connected`}
      text={others.length > 0 ? 'Try it again, or take another account. One is enough.' : undefined}
      onBack={onBack}
    >
      <Box icon={<StateMark is="failed" />} warn>
        {why} {!missing && needs}
        <div className={styles.buttons}>
          <Button look="secondary" onClick={onAgain}>
            Try again
          </Button>
          {page && (
            <Button look="ghost" onClick={() => void bridge?.open(page)}>
              Installation help
            </Button>
          )}
        </div>
      </Box>
      <Cards families={others} onPick={onPick} />
    </Screen>
  )
}

/** Who is connected. One that a CLI of this computer has already becomes an account at Start, unless it is unticked. */
function Connected({
  here,
  others,
  onPick,
  onAdd,
  onNext,
}: {
  here: Here
  others: readonly AgentFamily[]
  onPick: (family: AgentFamily) => void
  onAdd: () => void
  onNext: () => void
}) {
  const { logins, accounts } = here
  const names = [
    ...logins.map(({ family }) => ACCOUNTS[family].name),
    ...accounts.map(({ family, kind, label }) => (kind === 'login' && isAgent(family) ? ACCOUNTS[family].name : label)),
  ]
  const [one] = names
  return (
    <Screen
      is="connected"
      title={names.length === 1 ? `${one} is connected` : 'Your accounts are connected'}
      text="One is enough. You can add others at any time, under Accounts."
      main={{
        label: 'Go on',
        disabled: accounts.length === 0 && !logins.some(({ use }) => use),
        onPress: onNext,
      }}
    >
      <Accounts here={here} />
      <p className={styles.or}>Or something else</p>
      <div className={styles.list}>
        {others.map((family) => (
          <Way
            key={family}
            lead={<Logo family={family} size={18} />}
            name={ACCOUNTS[family].name}
            small={ACCOUNTS[family].needs}
            onPress={() => onPick(family)}
          />
        ))}
        <Way
          lead={<Icon src={iconPlus} size={18} />}
          name="Another account, or an API key"
          small="For people who have more than one."
          onPress={onAdd}
        />
      </div>
    </Screen>
  )
}

/** The accounts that are there, as a list. */
export function Accounts({ here: { logins, accounts, tickLogin } }: { here: Here }) {
  return (
    <div className={styles.list}>
      {logins.map((login) => (
        // biome-ignore lint/a11y/noLabelWithoutControl: CheckBox is the input of this label
        <label key={login.family} className={styles.high}>
          <CheckBox checked={login.use} onChange={(use) => tickLogin(login, use)} />
          <Logo family={login.family} size={18} />
          <span className={styles.words}>
            <span className={styles.rowName}>{ACCOUNTS[login.family].name}</span>
            <span className={styles.small}>{detailOf(login.family, login.plan)}</span>
          </span>
        </label>
      ))}
      {accounts.map(({ id, family, kind, label, info }) => (
        <div key={id} className={styles.high}>
          <StateMark is="done" label="Connected" />
          {isAgent(family) && <Logo family={family} size={18} />}
          <span className={styles.words}>
            <span className={styles.rowName}>
              {kind === 'login' && isAgent(family) && label === FAMILY_NAMES[family] ? ACCOUNTS[family].name : label}
            </span>
            <span className={styles.small}>
              {kind === 'key' ? 'API key, paid by use' : isAgent(family) && detailOf(family, info?.plan)}
            </span>
          </span>
        </div>
      ))}
    </div>
  )
}
