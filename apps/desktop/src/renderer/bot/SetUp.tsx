import type { EngineClient } from '@vecdo/client'
import { BOT_DEFAULTS, type VecdoBot } from '@vecdo/protocol'
import { type KeyboardEvent, type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconClose from '../assets/icon-close.svg'
import { useConnectFor } from '../composer/ConnectAccount.tsx'
import { focusComposer } from '../composer/MessageEditor.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import styles from './SetUp.module.css'
import { AccountsStep } from './SetUpAccounts.tsx'
import { TurnOnStep, WorksOnStep } from './SetUpSteps.tsx'
import { closeSetUp, isSetUpOpen, keepSetUp, keptSetUp, useSetUpOpen } from './setting-up.ts'
import {
  backward,
  beginning,
  type Draft,
  type Hint,
  hintOf,
  keptOf,
  onward,
  SET_UP,
  type SetUp,
  type Step,
  toStep,
} from './setup.ts'
import { isUnsettled, settle, turnOn, WAS_LOST, whyNot } from './turn-on.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** So often it looks at the clock, for a limit that resets or a pause that ends meanwhile. */
const LOOK_MS = 30_000

/**
 * How the press of "Turn on" stands. `on`: the engine has done it, and the window hears of it in a moment. `lost`: the
 * connection ended before the answer, so nobody knows yet. With `why` it did not work, and nothing of it stayed.
 */
type Press = 'none' | 'runs' | 'on' | 'lost' | { why: string }

/**
 * "Set up Vecdo Bot", as the owner chose on 2026-12-31: a dialog in three steps, each of which asks one thing. Which
 * accounts the bot and its tasks may use, on which it works itself, and what it does once it is on. Then it goes straight
 * into its chat. What Vecdo can tell by itself is chosen beforehand, and a step that asks nothing is left out. Nothing is
 * kept before "Turn on", and only that press of the user turns it on. Settings › Vecdo Bot changes the same later.
 *
 * It is always there, also while it is closed: how a press ended is found out even when the user closed it meanwhile.
 */
export function SetUpBot({
  state,
  data,
  isConnected,
  onDone,
}: {
  state: Pick<EngineState, 'client' | 'heardBot'>
  /** All of the engine's data, with the chat of the bot itself. */
  data: EngineData
  /** It is of the connection of now, and not still of the one before, until a new one has told what there is. */
  isConnected: boolean
  /** The bot is on, and the user is still here: shows its chat. */
  onDone: () => void
}) {
  const { client } = state
  const isOpen = useSetUpOpen()
  // While the connection comes back the window knows nothing for a moment. The dialog stays as it was.
  const known = useRef(data)
  if (data.loaded) known.current = data
  const { bot, settings } = known.current
  const [press, setPress] = useState<Press>(isUnsettled() ? 'lost' : 'none')
  /** Of its chat. The same ones for each try, so that a second one makes no second chat. */
  const ids = useRef({ projectId: crypto.randomUUID(), workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID() })

  /** After a press that failed. It can be on all the same, because only the answer was lost. */
  const look = (why: string) =>
    settle(client, ids.current).then(
      (bot) => {
        if (bot) state.heardBot(bot)
        setPress(bot?.on ? 'on' : { why })
      },
      () => setPress('lost'),
    )
  const start = (draft: Draft) => {
    setPress('runs')
    turnOn(client, { draft, ids: ids.current }).then(
      (bot) => {
        state.heardBot(bot)
        setPress('on')
      },
      (error: unknown) => look(whyNot(error)),
    )
  }
  const looks = useEffectEvent(() => {
    if (press === 'lost') void look(WAS_LOST)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: with each new connection, until one can say it
  useEffect(() => looks(), [client, press])

  const isLoaded = data.loaded && isConnected
  const isOn = isLoaded && data.bot?.on === true
  const ends = useEffectEvent(() => {
    if (!isOn || press === 'runs' || press === 'lost') return
    // Else it was turned on elsewhere, like in another window, and nothing is left to do here.
    const isMine = press === 'on' && isSetUpOpen()
    keepSetUp(null)
    setPress('none')
    closeSetUp()
    if (!isMine) return
    onDone()
    requestAnimationFrame(() => focusComposer(false))
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the window knows that it is on, in any order
  useEffect(() => ends(), [isOn, press, isOpen])

  if (!isOpen || !bot || !settings) return null
  return (
    <SetUpDialog
      {...{ client, bot, press }}
      data={known.current}
      isLoaded={isLoaded}
      onTurnOn={start}
      onChanged={() => {
        if (typeof press === 'object') setPress('none')
      }}
      onClose={() => {
        // How it ended is known by then, but where the connection was lost.
        if (press !== 'lost') setPress('none')
        closeSetUp()
      }}
    />
  )
}

const STEPS: { step: Step; name: string }[] = [
  { step: 1, name: 'Accounts' },
  { step: 2, name: 'Works on' },
  { step: 3, name: 'Turn on' },
]

function SetUpDialog({
  client,
  bot,
  data: { settings, accounts, projects },
  isLoaded,
  press,
  onTurnOn,
  onChanged,
  onClose,
}: {
  client: EngineClient
  bot: VecdoBot
  data: EngineData
  /** The window has the data of the engine, which it has not while the connection comes back. */
  isLoaded: boolean
  press: Press
  onTurnOn: (draft: Draft) => void
  /** Something else is chosen, so what a press before it said is over. */
  onChanged: () => void
  onClose: () => void
}) {
  const own = settings?.vecdoBot
  const keep = own?.keep ?? BOT_DEFAULTS.keep
  // An engine from before its tasks could use keys has none on its board.
  const keys = bot.board.keys === undefined ? [] : accounts.filter(({ kind }) => kind === 'key')
  const [before] = useState(() => keptSetUp(own, accounts))
  const [setUp, setSetUp] = useState(() => before ?? beginning({ bot, own, accounts }))
  const [keysOpen, setKeysOpen] = useState(() => keys.length > 0 && keys.length === accounts.length)
  const [problem, setProblem] = useState<string | null>(null)
  const [, setLooked] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setLooked((times) => times + 1), LOOK_MS)
    return () => clearInterval(timer)
  }, [])
  const now = Date.now()

  const go = (next: SetUp) => {
    setSetUp(next)
    keepSetUp(next, own)
    setProblem(null)
    onChanged()
  }
  // What is chosen stays as the user left it. An account that is gone meanwhile is only left out of it.
  const draft = keptOf(setUp.draft, accounts)
  const change = (what: Partial<Draft>) => go({ ...setUp, draft: { ...setUp.draft, ...what } })
  const tick = (id: string) => change({ logins: [...new Set([...setUp.draft.logins, id])] })
  const connects = useConnectFor(tick)
  /** For what comes after an answer of the engine: the user may have chosen something else meanwhile. */
  const tickNow = useRef(tick)
  tickNow.current = tick
  const resume = (id: string) => {
    setProblem(null)
    // Who resumes it here wants it for the bot.
    client.request('account.pause', { id, pause: null }).then(
      () => tickNow.current(id),
      (error: unknown) => setProblem(messageOf(error)),
    )
  }

  const { step, first } = setUp
  const isLast = step === 3
  const isBusy = press === 'runs' || press === 'on'
  // Once the engine has done it nothing holds the user here, also not a window that does not hear of it.
  const close = press === 'runs' ? null : onClose
  const hint = hintOf(draft, accounts, keep, now)
  // What is chosen is on its way to the engine, or was when the connection ended: nothing of it changes now.
  const isHeld = isBusy || press === 'lost'
  const isOff = isHeld || connects.waits || hint?.stops === true || (isLast && !isLoaded)
  const goOn = () => {
    if (isOff) return
    if (isLast) onTurnOn(draft)
    else go(onward(setUp, accounts, now))
  }

  const asks = useId()
  const says = useId()
  const meant = useMeant(String(step))
  const box = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLButtonElement>(null)
  useKeys({ box, main, step, waits: connects.waits, onEscape: close })

  const shared = { accounts, draft, now, asks, onChange: change }
  return createPortal(
    <div className={styles.dim} data-dim>
      <div
        ref={box}
        className={styles.dialog}
        data-dialog
        data-steps={first < 3 || step < 3 || undefined}
        role="dialog"
        aria-modal
        aria-label={SET_UP}
        tabIndex={-1}
        onKeyDown={(event) => pressMain(event, main.current)}
      >
        <h2 className={styles.title}>{SET_UP}</h2>
        <button
          type="button"
          className={styles.close}
          aria-label="Close"
          title="Close"
          disabled={!close}
          onClick={onClose}
        >
          <Icon src={iconClose} />
        </button>
        {(first < 3 || step < 3) && (
          <ol className={styles.steps}>
            {STEPS.map((one) => (
              <li key={one.step}>
                <button
                  type="button"
                  className={styles.step}
                  data-is={one.step === step ? 'now' : one.step < step ? 'past' : undefined}
                  aria-current={one.step === step ? 'step' : undefined}
                  disabled={one.step >= step || isHeld}
                  onClick={() => go(toStep(setUp, one.step))}
                >
                  {one.step} {one.name}
                </button>
              </li>
            ))}
          </ol>
        )}
        <div ref={meant} className={styles.rest}>
          <div key={step} className={styles.body} inert={isHeld}>
            {step === 1 && (
              <AccountsStep
                {...{ ...shared, client, own, keep, keys, keysOpen, connects }}
                onKeysOpen={setKeysOpen}
                onLeave={onClose}
              />
            )}
            {step === 2 && <WorksOnStep {...shared} keep={keep} />}
            {step === 3 && settings && (
              <TurnOnStep
                {...{ ...shared, keys, settings, projects }}
                onStep={(to, opensKeys = false) => {
                  if (opensKeys) setKeysOpen(true)
                  go(toStep(setUp, to))
                }}
              />
            )}
          </div>
          <div className={styles.foot}>
            <Says
              id={says}
              {...{ press, problem, hint, isLast, isLoaded }}
              waits={connects.waits}
              isBack={before === setUp}
              onResume={resume}
            />
            <span className={styles.buttons}>
              <Button
                look="secondary"
                disabled={step === first ? isBusy : isHeld}
                onClick={step === first ? onClose : () => go(backward(setUp, accounts, now))}
              >
                {step === first ? 'Not now' : 'Back'}
              </Button>
              <Button
                ref={main}
                look={isLast ? 'ember' : 'primary'}
                aria-disabled={isOff || undefined}
                aria-describedby={`${asks} ${says}`}
                onClick={goOn}
              >
                {isBusy && <span className={styles.spinner} aria-hidden />}
                {!isLast ? 'Continue' : isBusy ? 'Turning on…' : typeof press === 'object' ? 'Try again' : 'Turn on'}
              </Button>
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The line beside the buttons: why it is not on, what hinders the bot with what is chosen, or what is good to know. */
function Says({
  id,
  press,
  problem,
  hint,
  waits,
  isBack,
  isLast,
  isLoaded,
  onResume,
}: {
  id: string
  press: Press
  problem: string | null
  hint: Hint | null
  /** An account is on its way. */
  waits: boolean
  /** The dialog has what was chosen before it was closed, and nothing was changed since. */
  isBack: boolean
  isLast: boolean
  isLoaded: boolean
  onResume: (id: string) => void
}) {
  const [look, words] = ((): [string | undefined, ReactNode] => {
    if (typeof press === 'object') return ['bad', press.why]
    if (problem) return ['bad', problem]
    if (press === 'lost')
      return ['warn', 'The connection to the engine was lost. Once it is back, Vecdo looks whether the bot is on.']
    if (!isLoaded) return ['warn', 'The connection to the engine was lost. Your choices stay here until it is back.']
    if (waits) return [undefined, 'You can go on once the account is connected.']
    if (hint?.resume) {
      const { account, or } = hint.resume
      return [
        'warn',
        <>
          {hint.text}{' '}
          <button type="button" className={styles.link} onClick={() => onResume(account.id)}>
            Resume it
          </button>
          , {or}.
        </>,
      ]
    }
    if (hint) return ['warn', hint.text]
    if (isBack) return [undefined, 'Your choices from before are still here.']
    return [undefined, isLast ? 'One press stops it again, any time.' : null]
  })()
  return (
    <p id={id} className={styles.line} data-look={look} role="status">
      {words}
    </p>
  )
}

/**
 * The keys of the dialog. They begin on its main button, also after each step, or on what has to be done before that can
 * be pressed, and stay in it. Escape closes it (`null`: not now), after what is open over it. When it closes they go back
 * to where they were.
 */
function useKeys({
  box,
  main,
  step,
  waits,
  onEscape,
}: {
  box: { current: HTMLDivElement | null }
  main: { current: HTMLButtonElement | null }
  step: Step
  /** An account is on its way, and what connects one is off meanwhile. */
  waits: boolean
  onEscape: (() => void) | null
}): void {
  useEffect(() => {
    const opener = document.activeElement
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])
  const begin = useEffectEvent(() => {
    const isOff = main.current?.getAttribute('aria-disabled') === 'true'
    const before = isOff ? box.current?.querySelector<HTMLElement>('[data-begin]:not(:disabled)') : null
    ;(before ?? main.current)?.focus()
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: at each step anew
  useEffect(() => begin(), [step])
  // What had the keys can go away, like the button of an account that is connected now.
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) begin()
  })
  // They waited on the main button. When no account came of it, they go back to what brings one.
  const after = useEffectEvent(() => {
    if (!waits && document.activeElement === main.current) begin()
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the account is there, or is not to come
  useEffect(() => after(), [waits])
  const press = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) onEscape?.()
    if (event.key !== 'Tab' || !box.current) return
    // A click beside the dialog takes the keys from everything: they come back into it.
    if (document.activeElement === document.body) {
      event.preventDefault()
      begin()
      return
    }
    if (!box.current.contains(document.activeElement)) return
    const buttons = box.current.querySelectorAll<HTMLElement>('button:not(:disabled)')
    const [first, last] = [buttons[0], buttons[buttons.length - 1]]
    const isAtEnd = event.shiftKey
      ? document.activeElement === first || document.activeElement === box.current
      : document.activeElement === last
    if (!isAtEnd) return
    event.preventDefault()
    ;(event.shiftKey ? last : first)?.focus()
  })
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => press(event)
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [])
}

/**
 * Return means the main button wherever the keys are, but on what has a meaning of its own for it, like another button or
 * a field. Held down, it goes only one step.
 */
function pressMain(event: KeyboardEvent<HTMLElement>, main: HTMLButtonElement | null): void {
  // The keys of a menu over the dialog come through here too.
  const target = event.target
  if (event.key !== 'Enter' || event.defaultPrevented || !(target instanceof Element)) return
  if (!event.currentTarget.contains(target)) return
  const isChoice = target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio')
  if (!event.repeat && target !== event.currentTarget && !isChoice) return
  event.preventDefault()
  if (!event.repeat) main?.click()
}
