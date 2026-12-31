import { stateOf } from '@vecdo/protocol'
import iconLead from '../assets/icon-bot.svg'
import iconTest from '../assets/icon-check-16.svg'
import iconAsk from '../assets/icon-show.svg'
import { nameOf, type Part, textOf } from '../composer/chips.ts'
import { focusComposer } from '../composer/MessageEditor.tsx'
import { Icon } from '../parts/parts.tsx'
import { isAway } from '../shell/hiding.ts'
import type { EngineData } from '../state/engine-state.ts'
import styles from './FirstMessages.module.css'
import { openTasks, projectsOf } from './mentions.ts'

interface First {
  icon: string
  /** The names in it are chips, as after "@": so two of one name are never confused, and no name counts as their words. */
  message: Part[]
}

/** What to begin with, about what there is: at most three messages, none where there is no project yet. */
export function firstMessages(
  data: Pick<EngineData, 'bot' | 'projects' | 'workspaces' | 'chats'>,
  led: ReadonlySet<string>,
): First[] {
  const [project] = projectsOf(data)
  if (!project) return []
  const its: Part = { k: 'ref', ref: { kind: 'project', id: project.id }, name: project.name }
  const tasks = openTasks(data)
  const isOfUser = (id: string) => data.projects.some((one) => one.id === id && !one.computer)
  // One that works on for them now, which they could hand over: not one that it leads, or that they took back from it, nor
  // one that they hid.
  const works = tasks.find(
    ({ workspace, chat }) =>
      stateOf(chat).is === 'works' &&
      isOfUser(workspace.projectId) &&
      !isAway({ workspace, chat }) &&
      !led.has(workspace.id) &&
      !workspace.keptAt &&
      workspace.leadChatId === null &&
      workspace.automationId === null,
  )
  const task: Part | null = works
    ? { k: 'ref', ref: { kind: 'task', id: works.chat.id }, name: works.workspace.name }
    : null
  return [
    {
      icon: iconAsk,
      message: tasks.length > 0 ? ['What is still open in my projects?'] : ['What should I do first in ', its, '?'],
    },
    ...(task ? [{ icon: iconLead, message: ['Lead ', task, ' until it is done'] }] : []),
    { icon: iconTest, message: ['Run the tests in ', its, ' and fix what fails'] },
  ]
}

/**
 * What the user can begin with in the empty chat of Vecdo Bot. A press only writes it into the message box, where they
 * read it, change it and send it themselves: nothing starts by it. What they wrote there already stays.
 */
export function FirstMessages({
  messages,
  text,
  onText,
}: {
  messages: readonly First[]
  /** What stands in the message box. */
  text: string
  onText: (text: string) => void
}) {
  const texts = messages.map(({ message }) => textOf(message))
  const put = (next: string) => {
    const isFree = text.trim() === '' || texts.includes(text)
    onText(isFree ? next : `${text.trimEnd()}\n${next}`)
    // Once the box has the words.
    requestAnimationFrame(() => focusComposer())
  }
  return (
    <>
      <ul className={styles.list}>
        {messages.map(({ icon, message }, at) => (
          <li key={texts[at]}>
            <button type="button" className={styles.first} onClick={() => put(texts[at] ?? '')}>
              <Icon src={icon} colour="var(--brand-ember)" />
              <span>{message.map((part) => (typeof part === 'string' ? part : nameOf(part))).join('')}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className={styles.note}>Change its accounts and limits any time in Settings › Vecdo Bot.</p>
    </>
  )
}
