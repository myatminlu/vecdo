import type { DeciderMode, DeciderRun, Settings } from '@vecdo/protocol'
import { useState } from 'react'
import { DAILY_MAX, dailyMaxLabel, MODE_DETAILS, MODE_LABELS, weekLine } from '../decider/plan.ts'
import { Segmented, Toggle } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import page from './page.module.css'
import { SettingsList, SettingsRow } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Settings / Decider: only what a person needs to choose, as the owner decided. What it decides and how sure it has to
 * be, it learns from the user's answers and ratings, out of sight.
 */
export function DeciderPage({ state, settings, runs }: { state: EngineState; settings: Settings; runs: DeciderRun[] }) {
  const [problem, setProblem] = useState<string | null>(null)
  const { decider } = settings
  const change = (changes: Partial<Settings['decider']>) => {
    setProblem(null)
    state.client
      .request('settings.set', { decider: { ...decider, ...changes } })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }
  const modes = (['off', 'learn', 'on'] as const).map((mode) => ({ value: mode, label: MODE_LABELS[mode] }))
  const limits = DAILY_MAX.map((max) => ({ value: dailyMaxLabel(max), label: dailyMaxLabel(max) }))
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Decider</h1>
        <p className={page.intro}>
          Answers the questions of agents the way you would, so that work goes on without you. Anything important,
          costly or hard to undo is always yours.
        </p>
        <div className={page.gap} />
        <SettingsList label="Decider">
          <SettingsRow
            name="Mode"
            detail={MODE_DETAILS[decider.mode]}
            control={
              <Segmented<DeciderMode>
                choices={modes}
                value={decider.mode}
                label="Mode of the Decider"
                onChange={(mode) => change({ mode })}
              />
            }
          />
          <SettingsRow
            name="A day at most"
            detail="Then it leaves the rest to you until the next day."
            control={
              <Segmented
                choices={limits}
                value={dailyMaxLabel(decider.dailyMax)}
                label="Decisions a day at most"
                onChange={(label) => change({ dailyMax: label === 'Unlimited' ? null : Number(label) })}
              />
            }
          />
          <SettingsRow
            name="Other agents"
            detail="For big decisions, it also asks an agent of another family, like Codex. With your logins, never an API key."
            control={
              <Toggle
                on={decider.otherAgents}
                label="Ask other agents for big decisions"
                onChange={(on) => change({ otherAgents: on })}
              />
            }
          />
        </SettingsList>
        <p className={page.note}>{weekLine(runs)}</p>
        {problem && <p className={page.problem}>{problem}</p>}
      </div>
    </div>
  )
}
