import { LEARNED_DAYS, LEARNS_AFTER, type LearnedRule, type VecdoBot } from '@vecdo/protocol'
import { useContext } from 'react'
import { TakeBack, useSaying } from '../bot/LearnedLine.tsx'
import { inOrder, LearnedRules, learnedNote, ruleDetail, ruleName } from '../bot/learned.ts'
import { Button } from '../parts/parts.tsx'
import page from './page.module.css'
import { SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import styles from './VecdoBotPage.module.css'

/**
 * Settings / Vecdo Bot / What it learned from you: every rule by which it does something without asking, with Take back,
 * what waits for the user's word, and how much less they were asked, as the engine counted it.
 */
export function BotLearned({ learned }: { learned: NonNullable<VecdoBot['learned']> }) {
  const here = useContext(LearnedRules)
  const { times, days, withinDays } = LEARNS_AFTER
  return (
    <>
      <SettingsHeading title="What it learned from you" note={learnedNote(learned)} />
      <SettingsList label="What it learned from you">
        {learned.rules.length === 0 && (
          <p className={styles.empty}>Nothing yet. What you allow again and again, and never refuse, comes here.</p>
        )}
        {inOrder(learned.rules).map((rule) => (
          <Rule key={rule.id} rule={rule} detail={ruleDetail(rule, here?.projectName ?? (() => null))} />
        ))}
      </SettingsList>
      <p className={page.note}>
        Vecdo counts only your own answers in the app: the same, allowed {times} times on {days} days within{' '}
        {withinDays}. What can be undone the bot then does by itself, and for the rest you are asked once. One “Don’t
        allow” ends a rule, and so do {LEARNED_DAYS} days without use.
      </p>
    </>
  )
}

function Rule({ rule, detail }: { rule: LearnedRule; detail: string }) {
  const here = useContext(LearnedRules)
  const { busy, problem, say } = useSaying()
  const { text, code } = ruleName(rule)
  return (
    <SettingsRow
      name={text}
      codeName={code}
      wrap
      detail={problem ?? detail}
      control={
        rule.status === 'active' ? (
          <TakeBack rule={rule} look="secondary" />
        ) : (
          <span className={page.rowActions}>
            {rule.status === 'offered' && (
              <Button look="ghost" disabled={busy} onClick={() => say(async () => here?.takeBack(rule.id))}>
                Keep asking me
              </Button>
            )}
            <Button
              look={rule.status === 'offered' ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => say(async () => here?.handOver(rule))}
            >
              Hand over
            </Button>
          </span>
        )
      }
    />
  )
}
