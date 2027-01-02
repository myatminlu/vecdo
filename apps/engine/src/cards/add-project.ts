import { randomUUID } from 'node:crypto'
import { FULL_ACCESS_MEANS, type ProjectAccess, staysWords } from '@vecdo/protocol'
import { z } from 'zod'
import { realOrNull, wholePath } from '../locate.ts'
import { isNamed } from '../named-folders.ts'
import { isWindows } from '../platform.ts'
import { folderAt, lookAtFolder, onDisk, type Places, type ProjectFound, placesOf } from '../project-folder.ts'
import type { Store } from '../store.ts'
import { personTime } from '../vecdo-bot-board.ts'
import { inLine } from '../vecdo-bot-lines.ts'
import { alike } from '../vecdo-bot-named.ts'
import type { FoundFolder } from '../workspaces.ts'
import { type CardAt, CardRefused, cardKind } from './kind.ts'

// A folder of this computer becomes a project, as the owner chose on 2026-12-24. The bot only names the folder, the
// engine looks at it and writes the card. What could go wrong, and what stands against it:
//
// - The path comes from a page or a task, not from the user. A card is only about a folder that the user wrote in this
//   turn, or added to it (`named-folders.ts`). For any other the bot hears no before anything looks at the disk, always
//   in the same words, so that it cannot find out by trying what is there. For one that they named it hears why there is
//   no card, but never what the engine found for a card that is shown.
// - A link is swapped after the card was shown. The card has the real path, and keeps which folder that was, by the
//   number that the disk gave it. Both are compared at the press, and once more right before the project is stored, with
//   nothing in between.
// - The settings of a repository start a program once Vecdo uses git there, or send a sign-in to another server. A
//   repository gets a card only when all of its own settings are known as harmless (`repository-settings.ts`), and
//   looking at it starts nothing.
// - It is more than one project, like the home folder, or holds what no agent may read, like keys, the logins of the
//   accounts or Vecdo's own data (`closedPlace`).
// - It comes with more than a new project has. It has the default permissions, or Full access where the user gave that to
//   every project, also to those that are added later: the card says which, with what it means, and the press adds
//   nothing when that is otherwise by then. One that was removed before comes back with nothing that was set for it
//   (`Store.addProject`) but its rules and its memory, which agents read from the first task on, so the card says that
//   they count again, and that the user had left it out of Full access, which counts still.
// - It comes under Vecdo Bot at once, and nobody asks the user there: they handed over everything, which is every project
//   that is added later too. The card says so, and until when, and the press adds nothing when that is otherwise by then.

interface Change extends ProjectFound {
  /** The id of the project, the same however often it is added. */
  id: string
  /** The bot goes on in the project, so it is woken. */
  goesOn: boolean
  /** Until when Vecdo Bot leads it from the start, because everything is handed over (`Store.leadsFrom`). */
  led?: { until: number | null } | null
  /** How freely its agents work from the start (`Store.accessFrom`), and what stays the user's own there, in words. */
  may?: { access: ProjectAccess; isLeftOut: boolean; stays: string }
}

/** The same for a folder now. */
const mayFrom = (store: Store, path: string): NonNullable<Change['may']> => ({
  ...store.accessFrom(path),
  stays: staysWords(store.fullAccess(), null),
})

/** The kind, with the places of a computer. Other ones only in tests, whose folders are all temporary. */
export const addProjectAt = (placesFor: (data: string) => Places) => {
  const look = (path: string, { parts: { store, dataDir } }: CardAt) =>
    lookAtFolder(path, { store, places: placesFor(dataDir) })

  return cardKind({
    name: 'add-project',
    about:
      'The owner wants a folder of this computer to be a project in Vecdo. Only one that they named in their message to you now, by its whole path or with ~, or that they added to it. For any other ask them to write its whole path in quotes or to add the folder to their message.',
    values: z.object({
      path: z.string().trim().min(1).max(4_000).describe('The folder, by its path as the owner wrote it'),
      goesOn: z
        .boolean()
        .optional()
        .describe('True only when the owner also asked for work in the new project: you are woken once it is there'),
    }),

    resolve: async ({ path: written, goesOn = false }, at): Promise<Change> => {
      const { home } = placesFor(at.parts.dataDir)
      const plain = isWindows ? written.replace(/^~\\/, '~/') : written
      // Never from the folder that the engine runs in: a path that is not whole is one that nobody wrote.
      const path = /^(~\/|\/|[a-z]:[\\/])/i.test(plain) ? wholePath(plain, home, home) : null
      if (path === null || !isNamed(path, at.owner, { home, windows: isWindows })) {
        throw new CardRefused(
          'The owner did not name this folder in their message, so nothing looked for it. Ask them to write its whole path in quotes, or to add the folder to their message.',
        )
      }
      const real = onDisk(path)
      if (real === null) throw new CardRefused('There is no folder with this path.')
      const found = await look(real, at)
      const { store } = at.parts
      return { ...found, id: randomUUID(), goesOn, led: store.leadsFrom(found.path), may: mayFrom(store, found.path) }
    },

    of: ({ path }) => path,

    check: async (change, at) => {
      if (onDisk(change.path) !== change.path) throw new CardRefused('The folder is gone, or somewhere else by now.')
      const now = await look(change.path, at)
      if (now.path !== change.path || now.folder !== change.folder)
        throw new CardRefused('Another folder is at its place by now.')
      if (now.git !== change.git) throw new CardRefused('Its git is not as it was.')
      if (now.servers.join('\n') !== change.servers.join('\n'))
        throw new CardRefused('Its repository has other servers by now.')
      const [led, was] = [at.parts.store.leadsFrom(change.path), change.led ?? null]
      if ((led === null) !== (was === null) || led?.until !== was?.until)
        throw new CardRefused('What you handed over to Vecdo Bot is not as the card says any more.')
      const [may, said] = [mayFrom(at.parts.store, change.path), change.may]
      if (may.access !== (said?.access ?? 'guarded') || (may.access === 'full' && may.stays !== said?.stays))
        throw new CardRefused('What agents may do in a new project is not as the card says any more.')
    },

    describe: ({ path, name, git, servers: [server, ...more], goesOn, led, may }, { parts: { store } }) => {
      const twins = store.listProjects().filter((project) => alike(project.name) === alike(name))
      const end = led && (led.until === null ? 'until you take it back' : `until ${personTime(led.until)}`)
      return {
        title: `Add “${inLine(name, 200)}” as a project?`,
        rows: [
          { label: 'Folder', will: path },
          { label: 'Name', will: name },
          { label: 'Git', will: GIT[git] },
          ...(git === 'none' ? [] : [{ label: 'Its server', will: server ?? 'None' }]),
          ...(more.length > 0
            ? [{ label: 'It also fetches from or pushes to', will: more.join('\n'), long: true }]
            : []),
          {
            label: 'Permissions',
            will:
              may?.access === 'full'
                ? ['Full access, as you gave it to every project.', FULL_ACCESS_MEANS, may.stays]
                    .filter(Boolean)
                    .join(' ')
                : `The default ones: agents work in the data guard, and ask when it blocks something. Not Full access${may?.isLeftOut ? ', because you left this project out of it' : ''}.`,
            ...(may?.access === 'full' ? { long: true } : {}),
          },
        ],
        notes: [
          ...(end
            ? [
                `You handed over everything ${end}: Vecdo Bot leads this project too once it is there, and you are not asked there meanwhile.`,
              ]
            : []),
          ...(git === 'repository' ? [] : ['Its tasks work in copies of the folder, until it has git with a commit.']),
          ...twins
            .map((twin) => `There is a project with this name already, in ${inLine(twin.path, 300)}.`)
            .slice(0, 3),
          ...(store.wasProject(path) ? ['It was a project before: its rules and its memory count again.'] : []),
          'Adding it changes nothing in the folder.',
          ...(goesOn ? ['Vecdo Bot is told once it is there, and goes on with what you asked for in it.'] : []),
        ],
        back: 'Remove from Vecdo, in the menu of the project. The folder stays as it is.',
        button: 'Add project',
      }
    },

    asks: ({ id, path }) => ({ does: 'project.add', params: { id, path } }),
    apply: async ({ id, path, folder, git, goesOn }, { parts: { workspaces } }) => {
      const project = await workspaces.addProject({ id, path }, (found: FoundFolder) => {
        // Right before it is stored, with nothing in between.
        const isIt = found.path === path && realOrNull(path) === path && folderAt(path) === folder
        if (!isIt || found.git !== (git === 'repository'))
          throw new CardRefused('Another folder is at its place by now. Nothing was added.')
      })
      const name = inLine(project.name, 200)
      return {
        said: `“${name}” is a project now${project.access === 'full' ? ', with Full access' : ''}.`,
        ...(goesOn ? { tells: `The project “${name}” is there now, with the id ${project.id}.` } : {}),
      }
    },

    settle: ({ path, name }, { parts: { store } }) =>
      store.listProjects().some((project) => project.path === path)
        ? { state: 'done', said: `“${inLine(name, 200)}” is a project now.` }
        : { state: 'failed', said: 'Vecdo ended before it was added, so nothing was.' },
  })
}

const GIT = {
  repository: 'A git repository',
  empty: 'A git repository without a commit yet',
  none: 'None',
}

export const addProject = addProjectAt(placesOf)
