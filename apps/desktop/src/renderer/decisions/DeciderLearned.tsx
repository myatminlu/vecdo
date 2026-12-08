import {
  type DeciderLesson,
  type DeciderMode,
  type DeciderRun,
  type DeciderTopicState,
  TOPIC_NAMES,
} from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import { suggestOn } from '../decider/plan.ts'
import { Button } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './DecisionsPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Above the Decider's rows: what it has learned, each with a way back, as the owner wanted: to turn it on when it
 * nearly always answers like the user, the kinds of questions it answers by itself with Pause, and the lessons of 👎
 * with Forget.
 */
export function DeciderLearned({ state, mode, runs }: { state: EngineState; mode: DeciderMode; runs: DeciderRun[] }) {
  const { client } = state
  const [topics, setTopics] = useState<DeciderTopicState[]>([])
  const [lessons, setLessons] = useState<DeciderLesson[]>([])
  const [later, setLater] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [changed, setChanged] = useState(0)

  // A new answer or rating may have taught it something.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `runs` and `changed` are what make it read again
  useEffect(() => {
    let gone = false
    Promise.all([client.request('decider.topics', {}), client.request('decider.lessons', {})]).then(
      ([kinds, learned]) => {
        if (gone) return
        setTopics(kinds)
        setLessons(learned)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, runs, changed])

  const act = (request: Promise<unknown>) =>
    request.then(
      () => setChanged((count) => count + 1),
      (error: unknown) => setProblem(messageOf(error)),
    )
  const suggestion = later ? null : suggestOn(runs, mode)
  const earned = topics.filter(({ earnedAt }) => earnedAt !== null)
  return (
    <>
      {suggestion && (
        <div className={styles.suggest}>
          <p className={styles.suggestTitle}>
            It answered like you {suggestion.agreed} of {suggestion.total} times while it learned.
          </p>
          <p className={styles.whyLine}>
            Turn it on, and it answers the way you would when it is as sure as you asked, and asks you about the rest.
          </p>
          <div className={styles.suggestButtons}>
            <Button look="ghost" onClick={() => setLater(true)}>
              Later
            </Button>
            <Button
              onClick={() =>
                act(
                  client
                    .request('settings.get', {})
                    .then(({ decider }) => client.request('settings.set', { decider: { ...decider, mode: 'on' } })),
                )
              }
            >
              Turn on
            </Button>
          </div>
        </div>
      )}
      {earned.length > 0 && (
        <section className={styles.learned} aria-label="What it answers by itself">
          <p className={styles.whyTitle}>What it answers by itself</p>
          {earned.map(({ topic, agreed, total, paused }) => (
            <div key={topic} className={styles.learnedRow}>
              <span className={styles.what}>
                {TOPIC_NAMES[topic]}
                <span className={styles.whyQuiet}>
                  {total > 0 ? ` · like you ${agreed} of ${total} times` : ''}
                  {paused ? ' · paused' : ''}
                </span>
              </span>
              <button
                type="button"
                className={styles.remove}
                onClick={() => act(client.request('decider.pause', { topic, paused: !paused }))}
              >
                {paused ? 'Let it answer' : 'Pause'}
              </button>
            </div>
          ))}
        </section>
      )}
      {lessons.length > 0 && (
        <section className={styles.learned} aria-label="What it learned from you">
          <p className={styles.whyTitle}>What it learned from you</p>
          {lessons.map(({ id, text }) => (
            <div key={id} className={styles.learnedRow}>
              <span className={styles.lesson}>{text}</span>
              <button
                type="button"
                className={styles.remove}
                onClick={() => act(client.request('decider.forget', { id }))}
              >
                Forget
              </button>
            </div>
          ))}
        </section>
      )}
      {problem && <p className={styles.problem}>{problem}</p>}
    </>
  )
}
