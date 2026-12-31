import type { EngineClient } from '@vecdo/client'
import { type Account, isPaused } from '@vecdo/protocol'
import { Since } from '../accounts/SigningIn.tsx'
import { Mark } from '../appearance/Brand.tsx'
import { noAccount } from '../composer/choice.ts'
import { typedAddress } from '../first-launch/steps.ts'
import { Line, Press } from '../parts/Line.tsx'
import { Button } from '../parts/parts.tsx'
import type { Clone } from './clones.ts'
import { cloneAgain, dropClone } from './clones.ts'
import styles from './FirstTime.module.css'
import type { FirstWords } from './first-words.ts'

/** Three examples of a first message. They only fill the box: the user reads it there, changes it, and sends it. */
export function Examples({
  words,
  text,
  onPick,
}: {
  words: readonly FirstWords[]
  /** What is written now. Nothing takes the place of the user's own words. */
  text: string
  onPick: (text: string) => void
}) {
  const isFree = text.trim() === '' || words.some((one) => one.text === text)
  return (
    // It keeps its room, so that nothing moves with the first letter that the user writes.
    <div className={styles.examples} data-away={isFree ? undefined : ''}>
      <p className={styles.quiet}>Not sure what to write? Take one of these.</p>
      <div className={styles.chips}>
        {words.map((one) => (
          <button
            key={one.name}
            type="button"
            className={styles.chip}
            aria-pressed={one.text === text}
            onClick={() => onPick(one.text)}
          >
            {one.name}
          </button>
        ))}
      </div>
    </div>
  )
}

const whereFrom = (url: string) => {
  const host = typedAddress(url)?.host
  return host === 'github.com' ? 'GitHub' : (host ?? 'its address')
}

/**
 * A repository that the setup gets: how it goes, or why it did not come. `nudges`: so often Send was pressed meanwhile,
 * which sends nothing: what is written waits, and is never sent by itself.
 */
export function CloneLine({ client, clone, nudges }: { client: EngineClient; clone: Clone; nudges: number }) {
  const { id, name, url, since, problem } = clone
  if (problem)
    return (
      <Line
        mark="failed"
        nudges={nudges}
        buttons={
          <>
            <Press onPress={() => void cloneAgain(client, clone)}>Try again</Press>
            <Press onPress={() => dropClone(id)}>Leave it</Press>
          </>
        }
      >
        {name} did not come from {whereFrom(url)}. {problem}
      </Line>
    )
  return (
    <Line mark="works" nudges={nudges}>
      Getting {name} from {whereFrom(url)}, <Since at={since} />.{' '}
      {nudges > 0 ? 'Not sent yet. Your message waits here until it is there.' : 'You can write meanwhile.'}
    </Line>
  )
}

/**
 * In the place of the message box while the user looks around before the setup is over: what is still missing, and the
 * way there. Nothing can be sent before that, so nobody writes a message for nothing.
 */
export function NotSetUp({ accounts, onSetUp }: { accounts: Account[]; onSetUp: () => void }) {
  const isConnected = accounts.some((account) => noAccount([account]) === null || isPaused(account))
  return (
    <div className={styles.notSetUp}>
      <Mark className={styles.mark} />
      <h1 className={styles.heading}>{isConnected ? 'Two questions are left' : 'Connect an account to start'}</h1>
      <p className={styles.text}>
        {isConnected
          ? 'Which folder it works in, and how much it may do by itself.'
          : 'Vecdo lets an AI do the work, so it needs one account. One that you have already is enough.'}
      </p>
      <Button look="ember" onClick={onSetUp}>
        {isConnected ? 'Go on' : 'Connect an account'}
      </Button>
    </div>
  )
}
