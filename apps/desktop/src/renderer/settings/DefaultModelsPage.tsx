import { EFFORT_NAMES, FAMILY_NAMES, MENU_MODELS, type Settings } from '@vecdo/protocol'
import { useState } from 'react'
import iconCheck from '../assets/icon-check-16.svg'
import iconRemove from '../assets/icon-close-12.svg'
import { effortFor, type ModelChoice, modelChoices, moved, shortcutOf } from '../composer/choice.ts'
import { rememberedEffort } from '../composer/efforts.ts'
import { MODEL_LOGOS } from '../composer/ModelMenu.tsx'
import { Icon } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import styles from './DefaultModelsPage.module.css'
import page from './page.module.css'
import { SettingsHeading } from './rows.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Settings › Default models: the models of the model menu, at most five, in the order of their shortcuts, chosen from the
 * models of every agent. The others stay under More models in the menu.
 */
export function DefaultModelsPage({ state, data }: { state: EngineState; data: EngineData }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null)
  const settings = data.settings as Settings
  const models = modelChoices(data.accounts, settings.modelOrder)
  const chosen = settings.menuModels.flatMap((key) => models.find((model) => model.key === key) ?? [])
  const full = chosen.length >= MENU_MODELS
  const save = (menuModels: string[]) => {
    setProblem(null)
    state.client.request('settings.set', { menuModels }).catch((error: unknown) => setProblem(messageOf(error)))
  }
  const toggle = (model: ModelChoice) => {
    if (chosen.includes(model)) save(chosen.filter((each) => each !== model).map(({ key }) => key))
    else if (!full) save([...chosen.map(({ key }) => key), model.key])
  }
  // While a card is dragged, the others make room where it would land.
  const shown =
    drag && drag.from !== drag.over
      ? moved(chosen, drag.from, drag.over).flatMap((key) => chosen.find((model) => model.key === key) ?? [])
      : chosen
  const families = [...new Set(models.map(({ family }) => family))]

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Default models</h1>
        <SettingsHeading
          title="In the model menu"
          note={`Up to ${MENU_MODELS}, in this order. The others are under More models.`}
        />
        <ol className={styles.loadout} aria-label="In the model menu">
          {Array.from({ length: MENU_MODELS }, (_, index) => {
            const model = shown[index]
            if (!model) {
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: an empty place is its number
                <li key={index} className={styles.empty}>
                  <span className={styles.emptyText}>Empty</span>
                  <span className={styles.shortcut}>{shortcutOf(index)}</span>
                </li>
              )
            }
            const effort = effortFor(model.model, rememberedEffort(model.key))
            return (
              <li
                key={model.key}
                className={styles.card}
                draggable
                title="Drag to change the order"
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move'
                  setDrag({ from: index, over: index })
                }}
                onDragOver={(event) => {
                  if (!drag || index >= chosen.length) return
                  event.preventDefault()
                  if (drag.over !== index) setDrag({ ...drag, over: index })
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  if (drag && drag.from !== drag.over) save(moved(chosen, drag.from, drag.over))
                  setDrag(null)
                }}
                onDragEnd={() => setDrag(null)}
              >
                <div className={styles.cardTop}>
                  {MODEL_LOGOS[model.family] ? (
                    <img src={MODEL_LOGOS[model.family]} width={22} height={22} alt="" />
                  ) : (
                    <span className={styles.noLogo} />
                  )}
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Take ${model.model.name} out of the menu`}
                    onClick={() => toggle(model)}
                  >
                    <Icon src={iconRemove} size={12} />
                  </button>
                </div>
                <div className={styles.cardText}>
                  <span className={styles.cardName}>{model.model.name}</span>
                  <span className={styles.cardDetail}>
                    {effort ? EFFORT_NAMES[effort] : 'Automatic'} · {shortcutOf(index)}
                  </span>
                </div>
              </li>
            )
          })}
        </ol>

        <SettingsHeading
          title="All models"
          note={full ? 'The menu is full. Take one out to add another.' : 'Click one to put it in the menu.'}
        />
        {models.length === 0 ? (
          <p className={page.intro}>The models come from the accounts. Add an account first.</p>
        ) : (
          <div className={styles.agents}>
            {families.map((family) => (
              <section key={family} className={styles.agent} aria-label={FAMILY_NAMES[family]}>
                <p className={styles.agentName}>
                  {MODEL_LOGOS[family] && <img src={MODEL_LOGOS[family]} width={14} height={14} alt="" />}
                  {FAMILY_NAMES[family]}
                </p>
                {models
                  .filter((model) => model.family === family)
                  .map((model) => {
                    const isIn = chosen.includes(model)
                    return (
                      <button
                        key={model.key}
                        type="button"
                        className={styles.model}
                        aria-pressed={isIn}
                        disabled={!isIn && full}
                        onClick={() => toggle(model)}
                      >
                        <span className={styles.modelName}>{model.model.name}</span>
                        {model.model.isDefault && <span className={styles.modelNote}>Default</span>}
                        <span className={styles.space} />
                        {isIn && <Icon src={iconCheck} />}
                      </button>
                    )
                  })}
              </section>
            ))}
          </div>
        )}
        {problem && <p className={page.problem}>{problem}</p>}
      </div>
    </div>
  )
}
