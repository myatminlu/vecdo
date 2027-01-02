import type { EngineClient } from '@vecdo/client'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { dropConnect, useConnect } from '../accounts/connecting.ts'
import { Mark } from '../appearance/Brand.tsx'
import { lessMotion } from '../appearance/prefs.ts'
import iconCheck from '../assets/icon-check.svg'
import iconRepository from '../assets/icon-repository.svg'
import { bridge } from '../engine.ts'
import { NOBODY } from '../git/Author.tsx'
import { GitLine } from '../git/GitLine.tsx'
import { useGit } from '../git/useGit.ts'
import { useGithub } from '../git/useGithub.ts'
import { keepFirstWords } from '../new-conversation/first-words.ts'
import { keepPlace } from '../new-conversation/kept-place.ts'
import { FROM_CURRENT } from '../new-conversation/plan.ts'
import { Line } from '../parts/Line.tsx'
import { Button, Icon, StateMark } from '../parts/parts.tsx'
import { knowsFullPermission } from '../permission/plan.ts'
import { UpdateCard } from '../shell/UpdateCard.tsx'
import { thisComputer } from '../where.ts'
import { AccountLine } from './AccountLine.tsx'
import { ACCOUNTS, AccountStep, Accounts } from './AccountStep.tsx'
import styles from './FirstLaunch.module.css'
import { FoundProjects } from './FoundProjects.tsx'
import { HowMuch } from './HowMuch.tsx'
import { Problem, ProjectStep, type Shown, shown, type Typed } from './ProjectStep.tsx'
import { type AskBefore, ChoiceProblem, namesOf, permissionOf, selectedNote, startUsing } from './plan.ts'
import { Screen, Way } from './Screen.tsx'
import {
  type Chosen,
  forgetSetup,
  getsItsGit,
  type KeptSetup,
  keepSetup,
  pageOf,
  readSetup,
  STEPS,
  type Step,
  stepNow,
  whoWorks,
} from './steps.ts'
import { useHere } from './useHere.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const NAMES: Record<Step, string> = { account: 'Account', project: 'Project', permission: 'Permission' }

/** What agents ask about until the settings are there. */
const ASK_FIRST: AskBefore = { push: true, publish: true, branch: false }

/**
 * The first launch of the app, as the owner chose on 2026-12-31: which account, which folder or repository, and how much
 * agents may do, one question on each screen, and Start, after which the message box is there with the cursor in it. Who
 * uses agents already has all of it on one screen. Nothing on it holds the user: every sign-in and every install can be
 * cancelled, and they go on while one runs. Nothing is made before Start, and closing the app loses nothing of it.
 */
export function FirstLaunch({
  client,
  onDone,
  onLook,
}: {
  client: EngineClient
  onDone: () => void
  /** The user looks around in the app before they have an account. */
  onLook: () => void
}) {
  const here = useHere(client)
  const git = useGit(client)
  const github = useGithub(client)
  const connect = useConnect(client)
  /** What the user had answered when the app was closed half way. */
  const [kept] = useState(readSetup)
  const [step, setStep] = useState<Step>(kept?.step ?? 'account')
  const [chosen, setChosen] = useState<Chosen | null>(kept?.chosen ?? null)
  const [said, setSaid] = useState<KeptSetup['way']>(kept?.way ?? null)
  const [asks, setAsks] = useState<AskBefore | null>(null)
  /** `everything`: this computer has all that it takes already. */
  const [mode, setMode] = useState<'looks' | 'steps' | 'everything'>('looks')
  const [choosing, setChoosing] = useState(false)
  const [pages, setPages] = useState<readonly Shown[]>([])
  const [typed, setTyped] = useState<Typed>({
    name: kept?.chosen?.kind === 'new' ? kept.chosen.name : null,
    author: (kept?.chosen && 'author' in kept.chosen && kept.chosen.author) || NOBODY,
    asked: false,
  })
  const [problem, setProblem] = useState<string | null>(null)
  const [starts, setStarts] = useState(false)
  /** The user went on from where they found it when they came back. */
  const [moved, setMoved] = useState(false)
  const starting = useRef(false)
  /** The answer to the last question, with what it means, and whether a press just changed it. */
  const answer = useRef<HTMLDivElement>(null)
  const answered = useRef(false)

  const { settings } = here
  // Neither is chosen beforehand, so that nobody has full permission who did not say so. What was said before counts, and
  // an engine that does not know full permission asks.
  const now = settings && (knowsFullPermission(settings) ? settings.fullPermission : false)
  const way = said ?? (now === true ? 'full' : now === false ? 'ask' : null)
  const askBefore = asks ?? settings?.askBefore ?? ASK_FIRST
  const families = [...here.logins.filter(({ use }) => use), ...here.accounts].map(({ family }) => family)
  const isConnected = families.length > 0
  const isConnecting = connect !== null && connect.step !== 'done' && connect.step !== 'failed'
  const who = whoWorks(isConnected ? families : connect ? [connect.family] : [])

  // Once it is known what is here, and only then, so that nothing changes under the hand of the user.
  const { knowsLogins, knowsProjects, logins, projects } = here
  const lacksGit = git.there === false
  useEffect(() => {
    if (mode !== 'looks' || !knowsLogins) return
    const isNew = !kept || (kept.step === 'account' && !kept.chosen)
    if (isNew && logins.length > 0) {
      if (!knowsProjects) return
      if (projects.length > 0 && !lacksGit) return setMode('everything')
    }
    setStep((last) => stepNow(last, { account: isConnected, chosen: kept?.chosen != null }))
    setMode('steps')
  }, [mode, kept, knowsLogins, knowsProjects, logins, projects, lacksGit, isConnected])

  // What the chosen one means stands below it, and in a low window under the buttons: it has to be read before Start.
  useEffect(() => {
    if (!said || !answered.current) return
    answered.current = false
    answer.current?.scrollIntoView?.({ block: 'nearest', behavior: lessMotion() ? 'auto' : 'smooth' })
  }, [said])

  /** It is over, so nothing is kept of it any more. */
  const over = useRef(false)
  useEffect(() => {
    if (!over.current) keepSetup({ step, chosen, way: said })
  }, [step, chosen, said])

  // On Windows git comes by itself, as the owner decided on 2026-12-26: with the first press for something that needs it.
  const [needsGit, setNeedsGit] = useState(false)
  const getsGit = needsGit && bridge?.platform === 'win32' && lacksGit && !git.comes && !git.problem
  // biome-ignore lint/correctness/useExhaustiveDependencies: `get` is made anew with each look
  useEffect(() => {
    if (getsGit) git.get()
  }, [getsGit])

  const go = (to: Step) => {
    setMoved(true)
    setProblem(null)
    setStep(to)
  }

  const start = async () => {
    if (starting.current || !settings || !way) return
    starting.current = true
    setStarts(true)
    setProblem(null)
    setNeedsGit(true)
    const isAll = mode === 'everything'
    try {
      const first = await startUsing(client, {
        ...{ logins, projects, askBefore },
        chosen: isAll ? null : chosen,
        permission: permissionOf(settings, way),
      })
      if (first) keepPlace({ projectId: first, place: FROM_CURRENT, also: [] })
      // Who has projects already needs no example of what to write.
      if (!isAll) keepFirstWords(first && chosen?.kind === 'new' ? first : null)
      over.current = true
      forgetSetup()
      // That it is connected stood here already, so the message box does not say it once more.
      if (connect?.step === 'done') dropConnect(client)
      onDone()
    } catch (error) {
      starting.current = false
      setStarts(false)
      if (error instanceof ChoiceProblem && chosen && !isAll) {
        if (error.needsAuthor) setTyped((now) => ({ ...now, asked: true }))
        // Where they chose it, which nobody knows any more after the app was closed.
        setPages((all) => (all.length > 0 ? all : [shown({ is: 'how' }), shown(pageOf(chosen))]))
        setStep('project')
      }
      setProblem(messageOf(error))
    }
  }

  const startNow =
    settings && !way
      ? { label: 'Choose one of the two', disabled: true, onPress: () => {} }
      : { label: starts ? 'Starting…' : 'Start', disabled: !settings || starts, onPress: start }
  const howMuch = (
    <div ref={answer} className={styles.howMuch}>
      <HowMuch
        settings={settings}
        way={way}
        askBefore={askBefore}
        onWay={(next) => {
          answered.current = true
          setMoved(true)
          setSaid(next)
        }}
        onAskBefore={setAsks}
      />
    </div>
  )

  if (mode === 'looks')
    return (
      <Frame client={client}>
        <p className={styles.looking} role="status">
          <StateMark is="works" />
          Vecdo looks at what is on {thisComputer()} already…
        </p>
      </Frame>
    )

  if (mode === 'everything' && choosing)
    return (
      <Frame client={client}>
        <FoundProjects here={here} onBack={() => setChoosing(false)} />
      </Frame>
    )
  if (mode === 'everything')
    return (
      <Frame client={client} lines={<GitLine git={git} asks />}>
        <Screen
          is="everything"
          title="Everything is here already"
          text="Vecdo found this on your computer. It uses what is ticked."
          beside={
            <Button look="ghost" onClick={() => setMode('steps')}>
              Step by step
            </Button>
          }
          over={<Problem text={problem} />}
          main={isConnected ? startNow : { ...startNow, disabled: true }}
        >
          <Accounts here={here} />
          <div className={styles.list}>
            <Way
              lead={<Icon src={iconRepository} size={18} />}
              name={selectedNote(projects)}
              small={namesOf(projects.filter(({ use }) => use)) || 'None of them comes along.'}
              onPress={() => setChoosing(true)}
            />
          </div>
          {howMuch}
        </Screen>
      </Frame>
    )

  /** What the user has answered of a question, which stands beside it. */
  function answerOf(one: Step): { is?: 'done' | 'late'; words?: string } {
    if (one === 'permission') return {}
    if (one === 'project') return chosen ? { is: 'done', words: chosen.name } : {}
    if (isConnected) {
      const [only, other] = [...new Set(families)]
      const name = only && !other && only in ACCOUNTS ? ACCOUNTS[only as keyof typeof ACCOUNTS].name : null
      return { is: 'done', words: name ?? `${families.length} accounts` }
    }
    return step === 'account' ? {} : { is: 'late', words: isConnecting ? 'on its way' : 'not yet' }
  }

  const isAt = { account: true, project: isConnected || isConnecting || step !== 'account' }
  const header = (
    <ol className={styles.steps} aria-label="Setup">
      {STEPS.map((one, n) => {
        const answer = answerOf(one)
        const words = (
          <>
            {answer.is === 'done' && <Icon src={iconCheck} size={12} colour="var(--status-done)" />}
            <span>
              {n + 1}. {NAMES[one]}
            </span>
            {answer.words && <span className={styles.answer}>{answer.words}</span>}
          </>
        )
        const opens = one === 'permission' ? isAt.project && chosen !== null : isAt[one]
        return (
          <li
            key={one}
            className={styles.step}
            data-is={one === step ? 'now' : answer.is}
            aria-current={one === step ? 'step' : undefined}
          >
            {one !== step && opens && !starts ? (
              <button type="button" className={styles.stepButton} onClick={() => go(one)}>
                {words}
              </button>
            ) : one === step ? (
              <span>
                {n + 1}. {NAMES[one]}
              </span>
            ) : (
              <span className={styles.stepWords}>{words}</span>
            )}
          </li>
        )
      })}
    </ol>
  )

  const isBack = kept !== null && !moved && (kept.step !== 'account' || kept.chosen !== null)
  const lines = (
    <>
      {isBack && (
        // An install or a sign-in ends with the app, so that is begun anew.
        <Line mark="done">
          You closed Vecdo half way.{' '}
          {isConnected ? 'Everything is as you left it.' : 'Connect your account again. The rest is as you left it.'}
        </Line>
      )}
      {step !== 'account' && (
        <>
          <AccountLine client={client} connected={isConnected} onShow={() => go('account')} />
          {!(step === 'project' && pages.at(-1)?.page.is === 'get-git') && (
            <GitLine git={git} asks={step === 'permission'} />
          )}
        </>
      )}
    </>
  )
  /** The chosen folder gets git with Start, so that has to be here by then. What else needs it waits for it itself. */
  const waitsForGit = git.comes !== null && chosen !== null && getsItsGit(chosen)

  return (
    <Frame client={client} header={header} lines={lines}>
      {step === 'account' && (
        <AccountStep
          client={client}
          here={here}
          onBegin={() => {
            setMoved(true)
            setNeedsGit(true)
          }}
          onNext={() => go(chosen ? 'permission' : 'project')}
          onLook={onLook}
        />
      )}
      {step === 'project' && (
        <ProjectStep
          {...{ client, here, git, github, who, chosen, pages, typed, problem }}
          onPages={setPages}
          onTyped={setTyped}
          onProblem={setProblem}
          onBegin={() => {
            setMoved(true)
            setNeedsGit(true)
          }}
          onChoose={(next) => {
            setChosen(next)
            go('permission')
          }}
          onBack={() => go('account')}
        />
      )}
      {step === 'permission' && (
        <Screen
          is="permission"
          title={`How much may ${who.in} do by itself?`}
          text="You can change it at any time, in Settings."
          onBack={starts ? undefined : () => go('project')}
          over={<Problem text={problem} />}
          main={
            isConnected
              ? waitsForGit
                ? { label: 'Waiting for git…', disabled: true, onPress: () => {} }
                : startNow
              : isConnecting
                ? { label: `Waiting for ${ACCOUNTS[connect.family].name}…`, disabled: true, onPress: () => {} }
                : { label: 'Connect an account', onPress: () => go('account') }
          }
        >
          {howMuch}
        </Screen>
      )}
    </Frame>
  )
}

/** What stands on every screen: the mark of the brand, the questions, a new version of Vecdo, and what still goes on. */
function Frame({
  client,
  header,
  lines,
  children,
}: {
  client: EngineClient
  header?: ReactNode
  lines?: ReactNode
  children: ReactNode
}) {
  return (
    <div className={styles.setUp}>
      <header className={styles.header}>
        <Mark className={styles.mark} />
        {header}
      </header>
      <div className={styles.update}>
        <UpdateCard goOnAfterRestart client={client} />
      </div>
      <div className={styles.lines}>{lines}</div>
      {children}
    </div>
  )
}
