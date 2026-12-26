import type { Project } from '@vecdo/protocol'
import { z } from 'zod'
import type { Store } from '../store.ts'
import { inLine } from '../vecdo-bot-lines.ts'
import { projectNamed } from '../vecdo-bot-named.ts'
import { CardRefused, cardKind } from './kind.ts'

// Whether a project is in the sidebar. Its tasks go on either way, and nothing goes away: that is "Remove from Vecdo",
// which only the user does themselves.

interface Change {
  id: string
  hidden: boolean
}

const WHERE = { shown: 'In the list of projects', hidden: 'Only in Hidden projects, in the menu of the sidebar' }
const whereOf = (hidden: boolean) => (hidden ? WHERE.hidden : WHERE.shown)

function found(store: Store, { id }: Change): Project {
  const project = store.listProjects().find((one) => one.id === id)
  if (!project) throw new CardRefused('The project is gone.')
  return project
}

export const hideProject = cardKind({
  name: 'hide-project',
  about:
    'The owner wants a project out of the sidebar, or back in it. Its tasks go on either way. Never when they want it removed: that only they do, with Remove from Vecdo in the menu of the project.',
  values: z.object({
    project: z.string().min(1).max(200).describe('The name or id of the project'),
    hidden: z.boolean().describe('True hides it from the sidebar, false shows it there again'),
  }),

  resolve: ({ project, hidden }, { parts: { store } }): Change => ({ id: projectNamed(store, project).id, hidden }),
  of: ({ id }) => id,

  check: (change, { parts: { store } }) => {
    if ((found(store, change).hiddenAt !== null) === change.hidden)
      throw new CardRefused(change.hidden ? 'It is hidden already.' : 'It is in the sidebar already.')
  },

  describe: (change, { parts: { store } }) => {
    const { name, path, hiddenAt } = found(store, change)
    const title = inLine(name, 200)
    return {
      title: change.hidden ? `Hide “${title}” from the sidebar?` : `Show “${title}” in the sidebar again?`,
      rows: [
        { label: 'Project', now: name, will: name },
        { label: 'Folder', now: path, will: path },
        { label: 'In the sidebar', now: whereOf(hiddenAt !== null), will: whereOf(change.hidden) },
      ],
      notes: ['Its tasks go on, and their questions still come.'],
      back: change.hidden
        ? 'Hidden projects, in the menu of the sidebar: a press on its name shows it again.'
        : 'Hide from the sidebar, in the menu of the project.',
      button: change.hidden ? 'Hide' : 'Show',
    }
  },

  asks: ({ id, hidden }) => ({ does: 'project.hide', params: { id, hidden } }),
  apply: (change, { parts: { store } }) => {
    const { name } = store.hideProject(found(store, change).id, change.hidden)
    return { said: `“${inLine(name, 200)}” is ${change.hidden ? 'hidden' : 'in the sidebar'} now.` }
  },
  settle: ({ id, hidden }, { parts: { store } }) =>
    store.listProjects().some((project) => project.id === id && (project.hiddenAt !== null) === hidden)
      ? { state: 'done', said: hidden ? 'It is hidden now.' : 'It is in the sidebar now.' }
      : { state: 'failed', said: 'Vecdo ended before that, so nothing was changed.' },
})
