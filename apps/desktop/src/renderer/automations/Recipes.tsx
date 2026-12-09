import type { McpServer } from '@vecdo/protocol'
import iconClock12 from '../assets/icon-clock-12.svg'
import iconZap12 from '../assets/icon-zap-12.svg'
import { Icon } from '../parts/parts.tsx'
import { hasConnection, modeName, RECIPES } from './plan.ts'
import styles from './Recipes.module.css'

/**
 * The recipes of "automations-daily" (tab 2), as the owner chose on 2026-12-09: what starts it, its steps, what it needs
 * and what it may do. One with times fills in a new automation; those that start when something happens come with the
 * watchers. `compact`: two columns, beside the editor.
 */
export function Recipes({
  servers,
  onPick,
  compact = false,
}: {
  servers: readonly Pick<McpServer, 'name'>[]
  onPick: (recipe: number) => void
  compact?: boolean
}) {
  return (
    <div className={compact ? styles.compact : styles.gallery}>
      {RECIPES.map((recipe, index) => (
        <button
          key={recipe.name}
          type="button"
          className={styles.recipe}
          disabled={recipe.schedule === null}
          title={recipe.schedule === null ? 'Comes with the next update' : undefined}
          onClick={() => onPick(index)}
        >
          <span className={styles.head}>
            <span className={styles.glyph} style={{ color: recipe.colour }}>
              {recipe.glyph}
            </span>
            <span className={styles.name}>{recipe.name}</span>
            {recipe.schedule === null && <span className={styles.soon}>Soon</span>}
          </span>
          <span className={styles.trigger}>
            <Icon
              src={recipe.schedule ? iconClock12 : iconZap12}
              size={12}
              colour={recipe.schedule ? undefined : 'var(--status-running)'}
            />
            {recipe.when}
          </span>
          <ol className={styles.steps}>
            {recipe.steps.map((step) => (
              <li key={step} className={styles.step}>
                {step}
              </li>
            ))}
          </ol>
          <span className={styles.chips}>
            {recipe.needs.map((need) => {
              const there = hasConnection(need, servers)
              return (
                <span key={need} className={there ? styles.connection : styles.missing}>
                  <i />
                  {there ? need : `${need} · add`}
                </span>
              )
            })}
            <span className={styles.mode}>{modeName(recipe.mode)}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
