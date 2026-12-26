import { z } from 'zod'
import type { Store } from '../store.ts'
import { inLine } from '../vecdo-bot-lines.ts'
import { alike, projectNamed } from '../vecdo-bot-named.ts'
import { CardRefused, cardKind } from './kind.ts'

// The name of a project in Vecdo, which only the user knows it by: its folder and its work stay as they are. Vecdo Bot
// finds projects by their names, so a card gives none a name that another one has.

interface Change {
  id: string
  was: string
  will: string
}

const SO = 'It has its new name now.'

/** Throws when another project has this name, or the project is gone. */
function free(store: Store, { id, will }: Change): void {
  const projects = store.listProjects()
  if (!projects.some((project) => project.id === id)) throw new CardRefused('The project is gone.')
  if (projects.some((project) => project.id !== id && alike(project.name) === alike(will)))
    throw new CardRefused(`Another project is called “${will}” already.`)
}

export const renameProject = cardKind({
  name: 'rename-project',
  about: 'The owner wants a project to have another name in Vecdo. Its folder keeps its own name.',
  values: z.object({
    project: z.string().min(1).max(200).describe('The name or id of the project'),
    name: z.string().trim().min(1).max(100).describe('Its new name, in one line'),
  }),

  resolve: ({ project: which, name }, { parts: { store } }): Change => {
    const project = projectNamed(store, which)
    // The app does not rename it either: Vecdo itself tells it by its name.
    if (project.computer) throw new CardRefused(`“${inLine(project.name, 80)}” keeps its name.`)
    if (/\p{Cc}/u.test(name)) throw new CardRefused('A name is one line.')
    if (project.name === name) throw new CardRefused('It is called like that already.')
    return { id: project.id, was: project.name, will: name }
  },

  of: ({ id }) => id,
  check: (change, { parts: { store } }) => free(store, change),

  describe: ({ id, was, will }, { parts: { store } }) => {
    const { name, path } = store.getProject(id)
    return {
      title: `Rename “${inLine(was, 200)}”?`,
      rows: [
        { label: 'Name', now: name, will, byBot: true },
        { label: 'Folder', now: path, will: path },
      ],
      notes: ['Only its name in Vecdo changes. Its folder and its tasks stay as they are.'],
      back: 'Rename…, in the menu of the project.',
      button: 'Rename',
    }
  },

  asks: ({ id, will }) => ({ does: 'project.rename', params: { id, name: will } }),
  apply: (change, { parts: { store } }) => {
    // Once more, with nothing in between.
    free(store, change)
    store.renameProject(change.id, change.will)
    return { said: SO }
  },
  settle: ({ id, will }, { parts: { store } }) =>
    store.listProjects().some((project) => project.id === id && project.name === will)
      ? { state: 'done', said: SO }
      : { state: 'failed', said: 'Vecdo ended before it was renamed, so nothing was.' },
})
