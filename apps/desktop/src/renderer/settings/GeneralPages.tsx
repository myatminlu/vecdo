import { type Account, FAMILY_NAMES, MENU_MODELS, type Settings } from '@vecdo/protocol'
import { useRef, useState } from 'react'
import iconAgents from '../assets/icon-agents.svg'
import { modelChoices } from '../composer/choice.ts'
import { MODEL_LOGOS } from '../composer/ModelMenu.tsx'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Toggle } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import page from './page.module.css'
import { ANSWER_AFTER, answerAfterLabel, reviewerChoices, reviewerLabel } from './plan.ts'
import { Choice, FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Changes settings of the engine, and says why when it cannot. */
function useChange(state: EngineState) {
  const [problem, setProblem] = useState<string | null>(null)
  const change = (changes: Partial<Settings>) => {
    setProblem(null)
    state.client.request('settings.set', changes).catch((error: unknown) => setProblem(messageOf(error)))
  }
  return { problem, change }
}

/** General: what Vecdo does by itself, which the user turns on. */
export function GeneralPage({
  state,
  settings,
  accounts,
}: {
  state: EngineState
  settings: Settings
  accounts: Account[]
}) {
  const { problem, change } = useChange(state)
  const [choosing, setChoosing] = useState(false)
  const reviewerChoice = useRef<HTMLButtonElement>(null)
  const { reviewer } = settings
  const sections: MenuSection[] = [
    {
      key: 'same',
      searched: true,
      rows: [
        {
          key: 'same',
          icon: iconAgents,
          name: 'The agent that did the work',
          selected: reviewer === null,
          onPick: () => change({ reviewer: null }),
        },
      ],
    },
    ...reviewerChoices(accounts).map(({ account, models }) => ({
      key: account.id,
      heading: `${FAMILY_NAMES[account.family]} ${account.label}`,
      searched: true,
      rows: models.map((model) => ({
        key: model.id,
        icon: MODEL_LOGOS[account.family] ?? iconAgents,
        name: model.name,
        detail: model.isDefault ? 'Default' : undefined,
        selected: reviewer?.accountId === account.id && reviewer.model === model.id,
        onPick: () => change({ reviewer: { accountId: account.id, model: model.id } }),
      })),
    })),
  ]
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>General</h1>
        <SettingsHeading title="Accounts" />
        <SettingsList>
          <SettingsRow
            name="Go on with another account at a limit"
            detail="Only with a login of the same agent that has more left. Never with an API key."
            control={
              <Toggle
                on={settings.autoSwitch}
                label="Go on with another account at a limit"
                onChange={(on) => change({ autoSwitch: on })}
              />
            }
          />
        </SettingsList>
        <SettingsHeading
          title="Model menu"
          note={`Up to ${MENU_MODELS} models come first. The others are under More models.`}
        />
        <SettingsList label="Model menu">
          {modelChoices(accounts, settings.modelOrder).map((model) => {
            const place = settings.menuModels.indexOf(model.key)
            const full = settings.menuModels.length >= MENU_MODELS
            const agent = FAMILY_NAMES[model.family]
            return (
              <SettingsRow
                key={model.key}
                name={model.model.name}
                detail={
                  place >= 0
                    ? `${agent}, number ${place + 1} in the menu`
                    : full
                      ? `${agent}. Turn another one off first.`
                      : agent
                }
                control={
                  <Toggle
                    on={place >= 0}
                    label={`${model.model.name} in the menu`}
                    disabled={place < 0 && full}
                    onChange={(on) =>
                      change({
                        menuModels: on
                          ? [...settings.menuModels, model.key]
                          : settings.menuModels.filter((key) => key !== model.key),
                      })
                    }
                  />
                }
              />
            )
          })}
        </SettingsList>
        <SettingsHeading title="Changes" />
        <SettingsList>
          <SettingsRow
            name="Review what a task changed"
            detail="After the checks pass, an agent in a clean session looks at the changes. It uses a little of a plan."
            control={
              <Toggle
                on={settings.review}
                label="Review what a task changed"
                onChange={(on) => change({ review: on })}
              />
            }
          />
          <SettingsRow
            name="Who reviews"
            detail="Another agent, best of another kind, finds more than the one that did the work."
            control={
              <Choice
                ref={reviewerChoice}
                label={reviewerLabel(settings, accounts)}
                open={choosing}
                onClick={() => setChoosing(!choosing)}
              />
            }
          />
        </SettingsList>
        {choosing && (
          <Menu
            anchor={reviewerChoice}
            align="right"
            search="Search accounts and models"
            sections={sections}
            onClose={() => setChoosing(false)}
          />
        )}
        {problem && <p className={page.problem}>{problem}</p>}
      </div>
    </div>
  )
}

/** When to ask: what agents stop for. Losing data and spending money are always asked. */
export function WhenToAskPage({ state, settings }: { state: EngineState; settings: Settings }) {
  const { problem, change } = useChange(state)
  const ask = settings.askBefore
  const [choosing, setChoosing] = useState(false)
  const afterChoice = useRef<HTMLButtonElement>(null)
  const afterSections: MenuSection[] = [
    {
      key: 'after',
      searched: false,
      rows: ANSWER_AFTER.map((minutes) => ({
        key: `${minutes}`,
        icon: iconAgents,
        name: answerAfterLabel(minutes),
        selected: settings.answerAfter === minutes,
        onPick: () => change({ answerAfter: minutes }),
      })),
    },
  ]
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>When to ask</h1>
        <p className={page.intro}>
          Agents work without asking. They stop only when something could lose data, go public or cost money.
        </p>
        <SettingsHeading title="Ask before" />
        <SettingsList>
          <SettingsRow
            name="Pushing its own branch and opening its pull request"
            detail="It can be deleted or closed again, so this is off at first."
            control={
              <Toggle
                on={ask.branch}
                label="Ask before pushing its own branch and opening its pull request"
                onChange={(on) => change({ askBefore: { ...ask, branch: on } })}
              />
            }
          />
          <SettingsRow
            name="Pushing other branches, merging and deploying"
            detail="Before an agent pushes to a branch like main, merges a pull request or deploys."
            control={
              <Toggle
                on={ask.push}
                label="Ask before pushing other branches, merging and deploying"
                onChange={(on) => change({ askBefore: { ...ask, push: on } })}
              />
            }
          />
          <SettingsRow
            name="Publishing"
            detail="Before an agent publishes something, like a package."
            control={
              <Toggle
                on={ask.publish}
                label="Ask before publishing"
                onChange={(on) => change({ askBefore: { ...ask, publish: on } })}
              />
            }
          />
          <SettingsRow
            name="Deleting files, data or git history"
            detail="It cannot be undone, so it is always asked."
            control={<FixedValue>Always on</FixedValue>}
          />
          <SettingsRow
            name="Spending money"
            detail="API keys and AI credits are only used when you allow it."
            control={<FixedValue>Always on</FixedValue>}
          />
        </SettingsList>
        <SettingsHeading title="Questions" />
        <SettingsList>
          <SettingsRow
            name="Go on with what the agent recommends after"
            detail="When you do not answer a question of an agent in time. Never for a permission."
            control={
              <Choice
                ref={afterChoice}
                label={answerAfterLabel(settings.answerAfter)}
                open={choosing}
                onClick={() => setChoosing(!choosing)}
              />
            }
          />
        </SettingsList>
        {choosing && (
          <Menu
            anchor={afterChoice}
            align="right"
            search="Search"
            sections={afterSections}
            onClose={() => setChoosing(false)}
          />
        )}
        {problem && <p className={page.problem}>{problem}</p>}
      </div>
    </div>
  )
}
