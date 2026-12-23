import type { BotFamily, Manages } from '@vecdo/protocol'
import { useState } from 'react'
import { BotMark } from './BotMark.tsx'
import styles from './Families.module.css'
import { BOT_NAME, familyWord, MANAGERS, taskWord } from './plan.ts'

/** How many tasks of a main chat show at most. The number at its right counts all of them. */
const SHOWN = 12

/** Of a task that the user took back alone, while the bot leads its main chat and the others. */
const KEPT = 'You took it back, so its main chat manages it, whoever manages the others.'

/**
 * The main chats that Vecdo Bot leads, each with its tasks below it, numbered as in the sidebar, and who manages them:
 * the main chat first, or the bot directly, as the owner chose on 2026-12-23. Never both.
 */
export function Families({
  families,
  onOpen,
  onManage,
}: {
  families: readonly BotFamily[]
  onOpen: (workspaceId: string) => void
  onManage: (workspaceId: string, who: Manages) => void
}) {
  // Closed and opened by hand. At first all are open but those whose work is done.
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set())
  const turn = (id: string) =>
    setTurned((now) => {
      const next = new Set(now)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return families.map((family) => {
    const { main, tasks, of, manages, chosen } = family
    const { text, tone } = familyWord(family)
    const open = (tone !== 'done') !== turned.has(main.chatId)
    return (
      <div key={main.chatId} className={styles.family}>
        <div className={styles.row}>
          <button
            type="button"
            className={styles.main}
            title={[`${main.project} · ${main.name}`, main.detail].filter(Boolean).join('\n')}
            onClick={() => onOpen(main.workspaceId)}
          >
            <span className={styles.dot} data-tone={tone ?? undefined} aria-hidden />
            <span className={styles.name}>{main.name}</span>
            <BotMark led />
          </button>
          <button
            type="button"
            className={styles.count}
            data-tone={tone === 'done' ? tone : undefined}
            aria-expanded={open}
            aria-label={`${text}. ${open ? 'Hide' : 'Show'} the tasks of ${main.name}`}
            onClick={() => turn(main.chatId)}
          >
            {text}
          </button>
        </div>
        {open && (
          <div className={styles.tasks}>
            {tasks.slice(0, SHOWN).map((task) => {
              const word = taskWord(task)
              return (
                <button
                  key={task.chatId}
                  type="button"
                  className={styles.task}
                  title={[`${task.project} · ${task.name}`, task.detail, task.led ? null : KEPT]
                    .filter(Boolean)
                    .join('\n')}
                  onClick={() => onOpen(task.workspaceId)}
                >
                  <span className={styles.number}>{task.number}</span>
                  <span className={styles.name}>{task.name}</span>
                  <span className={styles.word} data-tone={word.tone ?? undefined}>
                    {task.led ? word.text : `${word.text} · yours`}
                  </span>
                </button>
              )
            })}
            {of > SHOWN && <span className={styles.more}>and {of - SHOWN} more</span>}
            {/* biome-ignore lint/a11y/useSemanticElements: two buttons in a line, no fieldset of a form */}
            <div className={styles.managed} role="group" aria-label={`Who manages the tasks of ${main.name}`}>
              <span className={styles.label}>Managed by</span>
              <span className={styles.choices}>
                {MANAGERS.map(({ who, name, title }) => (
                  <button
                    key={who}
                    type="button"
                    className={styles.choice}
                    aria-pressed={manages === who}
                    title={
                      manages === who && !chosen ? `${title}\n${BOT_NAME} may change this until you choose.` : title
                    }
                    onClick={() => onManage(main.workspaceId, who)}
                  >
                    {name}
                  </button>
                ))}
              </span>
            </div>
          </div>
        )}
      </div>
    )
  })
}
