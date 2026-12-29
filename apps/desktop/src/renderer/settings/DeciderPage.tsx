import {
  type Account,
  type DeciderAgent,
  type DeciderDepth,
  type DeciderMode,
  type DeciderRun,
  type Decision,
  FAMILY_NAMES,
  type Settings,
} from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import iconAgents from '../assets/icon-agents.svg'
import { MODEL_LOGOS } from '../composer/ModelMenu.tsx'
import {
  DAILY_MAX,
  DEPTH_DETAILS,
  DEPTH_LABELS,
  dailyMaxLabel,
  MERGE_DETAIL,
  MERGE_WARNING,
  MODE_DETAILS,
  MODE_LABELS,
  SURE,
  secondLabel,
  thinkerLabel,
} from '../decider/plan.ts'
import { DeciderLog } from '../decisions/DeciderLog.tsx'
import { Menu, type MenuRow, type MenuSection } from '../parts/Menu.tsx'
import { logoColour, Segmented, Toggle } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import page from './page.module.css'
import { reviewerChoices } from './plan.ts'
import { Choice, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The logins with their models, for "Who thinks" and "Second opinion". A key would cost money for every answer. */
function agentSections(
  accounts: Account[],
  chosen: DeciderAgent | null,
  onPick: (agent: DeciderAgent) => void,
): MenuSection[] {
  return reviewerChoices(accounts).map(({ account, models }) => ({
    key: account.id,
    heading: `${FAMILY_NAMES[account.family]} ${account.label}`,
    searched: true,
    rows: models.map((model) => ({
      key: model.id,
      icon: MODEL_LOGOS[account.family] ?? iconAgents,
      iconColour: MODEL_LOGOS[account.family] ? logoColour(account.family) : undefined,
      name: model.name,
      detail: model.isDefault ? 'Default' : undefined,
      selected: chosen?.accountId === account.id && chosen.model === model.id,
      onPick: () => onPick({ accountId: account.id, model: model.id }),
    })),
  }))
}

/**
 * Settings / Decider: how it works, who thinks and questions it, how deeply, how sure it has to be, and how often; whether
 * it may merge the pull request of a task when everything is green, off at first. Under them, what it thought and
 * decided, the newest first, like in the Decision Box, where the user rates its answers.
 */
export function DeciderPage({
  state,
  settings,
  accounts,
  runs,
}: {
  state: EngineState
  settings: Settings
  accounts: Account[]
  runs: DeciderRun[]
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const [menu, setMenu] = useState<'thinker' | 'second' | null>(null)
  /** The questions the runs were about, for their titles. Read again when it has thought about another one. */
  const [decisions, setDecisions] = useState<Decision[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run is what makes it read the questions again
  useEffect(() => {
    let gone = false
    state.client.request('decision.list', {}).then(
      (all) => !gone && setDecisions(all),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [state, runs.length])
  const thinkerChoice = useRef<HTMLButtonElement>(null)
  const secondChoice = useRef<HTMLButtonElement>(null)
  const { decider } = settings
  /** Only what changes: the engine keeps the rest as it is. */
  const change = (changes: Partial<Settings['decider']>) => {
    setProblem(null)
    setMenu(null)
    state.client.request('settings.set', { decider: changes }).catch((error: unknown) => setProblem(messageOf(error)))
  }
  const modes = (['off', 'learn', 'on'] as const).map((mode) => ({ value: mode, label: MODE_LABELS[mode] }))
  const depths = (['quick', 'adaptive', 'deep'] as const).map((depth) => ({ value: depth, label: DEPTH_LABELS[depth] }))
  const sures = SURE.map((sure) => ({ value: String(sure), label: `${sure}%` }))
  const limits = DAILY_MAX.map((max) => ({ value: dailyMaxLabel(max), label: dailyMaxLabel(max) }))
  const first = (rows: MenuRow[]): MenuSection => ({ key: 'first', searched: true, rows })
  const thinkerMenu: MenuSection[] = [
    first([
      {
        key: 'asked',
        icon: iconAgents,
        name: 'The agent that asked',
        selected: decider.thinker === null,
        onPick: () => change({ thinker: null }),
      },
    ]),
    ...agentSections(accounts, decider.thinker, (thinker) => change({ thinker })),
  ]
  const secondMenu: MenuSection[] = [
    first([
      {
        key: 'same',
        icon: iconAgents,
        name: 'The one who thinks',
        selected: decider.second === null && !decider.otherAgents,
        onPick: () => change({ second: null, otherAgents: false }),
      },
      {
        key: 'others',
        icon: iconAgents,
        name: 'Another family, with the most left',
        selected: decider.second === null && decider.otherAgents,
        onPick: () => change({ second: null, otherAgents: true }),
      },
    ]),
    ...agentSections(accounts, decider.second, (second) => change({ second })),
  ]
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
            name="Who thinks"
            detail="Better when it is not the agent that works on the task. With your accounts, never an API key."
            control={
              <Choice
                ref={thinkerChoice}
                label={thinkerLabel(decider, accounts)}
                open={menu === 'thinker'}
                onClick={() => setMenu(menu === 'thinker' ? null : 'thinker')}
              />
            }
          />
          <SettingsRow
            name="Second opinion on big decisions"
            detail="Another agent questions the answer from the other side, and you are asked when they disagree."
            control={
              <Choice
                ref={secondChoice}
                label={secondLabel(decider, accounts)}
                open={menu === 'second'}
                onClick={() => setMenu(menu === 'second' ? null : 'second')}
              />
            }
          />
          <SettingsRow
            name="How deeply it thinks"
            detail={DEPTH_DETAILS[decider.depth]}
            control={
              <Segmented<DeciderDepth>
                choices={depths}
                value={decider.depth}
                label="How deeply the Decider thinks"
                onChange={(depth) => change({ depth })}
              />
            }
          />
          <SettingsRow
            name="Ask me when it is less sure than"
            detail="How often it answered like you is in the Decision Box."
            control={
              <Segmented
                choices={sures}
                value={String(decider.sure)}
                label="Ask me when the Decider is less sure than"
                onChange={(sure) => change({ sure: Number(sure) })}
              />
            }
          />
          <SettingsRow
            name="A day at most"
            detail="To spare your plans. Then it leaves the rest to you until the next day."
            control={
              <Segmented
                choices={limits}
                value={dailyMaxLabel(decider.dailyMax)}
                label="Decisions a day at most"
                onChange={(label) => change({ dailyMax: label === 'Unlimited' ? null : Number(label) })}
              />
            }
          />
        </SettingsList>
        <SettingsHeading title="Pull requests" />
        <SettingsList label="Pull requests">
          <SettingsRow
            name="Merge when everything is green"
            wrap
            detail={
              <>
                {MERGE_DETAIL}
                <br />
                {MERGE_WARNING}
              </>
            }
            control={
              <Toggle
                on={decider.merge}
                label="Merge when everything is green"
                onChange={(merge) => change({ merge })}
              />
            }
          />
        </SettingsList>
        <SettingsHeading title="What it decided" note={`${runs.filter(({ status }) => status !== 'skipped').length}`} />
        <DeciderLog
          runs={runs}
          decisions={decisions}
          onRate={async (run, rating, wanted, why) => {
            await state.client.request('decider.rate', { id: run.id, rating, wanted, why })
          }}
        />
        {problem && <p className={page.problem}>{problem}</p>}
      </div>
      {menu === 'thinker' && (
        <Menu
          anchor={thinkerChoice}
          align="right"
          search="Search accounts and models"
          sections={thinkerMenu}
          onClose={() => setMenu(null)}
        />
      )}
      {menu === 'second' && (
        <Menu
          anchor={secondChoice}
          align="right"
          search="Search accounts and models"
          sections={secondMenu}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  )
}
