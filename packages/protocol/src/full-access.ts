import { z } from 'zod'
import type { Project } from './index.ts'

// Full access for every project at once, with what stays the user's own, as the owner asked on 2026-12-29: one switch or
// one sentence, also for the projects that they add later, and never one by one again. What it means stands here in
// words, before and after, so that the app, the terminal and the chat of Vecdo Bot say the same. What it lets agents do
// is the engine's (`Store` there), and what stays theirs too (stays-yours.ts there).

/**
 * Where something stays the user's own, however freely agents work: nobody does it there but by their own words, each
 * time. `web`: in projects that have a web frontend, as Vecdo finds it in their files.
 */
export const StaysYours = z.enum(['nowhere', 'web', 'all'])
export type StaysYours = z.infer<typeof StaysYours>

export const FullAccess = z.object({
  /** Every project has Full access, also one that is added later, but This computer and those that the user left out. */
  all: z.boolean(),
  /** Merging into the main branch, and pushing to it. */
  merge: StaysYours,
  deploy: StaysYours,
  /** Publishing packages, and releasing. */
  publish: StaysYours,
})
export type FullAccess = z.infer<typeof FullAccess>

export const FULL_ACCESS_DEFAULTS: FullAccess = {
  all: false,
  merge: 'nowhere',
  deploy: 'nowhere',
  publish: 'nowhere',
}

/** Of two places where something stays theirs the one with more in it. */
export const moreOf = (one: StaysYours, other: StaysYours): StaysYours =>
  StaysYours.options.indexOf(one) >= StaysYours.options.indexOf(other) ? one : other

/** What can stay theirs, and how it is called in a sentence. */
export const STAYS = {
  merge: 'merging into the main branch',
  deploy: 'deploying',
  publish: 'publishing and releasing',
} as const
export type Stays = keyof typeof STAYS

/** The name of it, everywhere the same, and what it is in one line beside full permission, which it is more than. */
export const FULL_ACCESS_NAME = 'Full access'
export const FULL_ACCESS_IS =
  'The same without the data guard, as in your own terminal: they can change every file of yours. They merge, deploy and publish by themselves, but where you keep that for yourself.'

/** What it lets agents do, told before it takes effect and as long as it is on. */
export const FULL_ACCESS_MEANS =
  'With it no data guard holds agents, as in your own terminal: a command can change every file of yours, a script can read your passwords and keys too, and a mistake, or a page that talks an agent into something, reaches just as far. They merge, deploy and publish by themselves, but where you keep that for yourself. Nothing holds back what pays, nor a command or a button that signs in, nor a tool or a button that deletes.'

/** What it does not change, as far as Vecdo sees what an agent does. */
export const FULL_ACCESS_KEEPS =
  'A command that deletes what Vecdo cannot keep first, or that shows a password or a key, is still left to you, where Vecdo sees what it does. This computer has it only when you turn it on there. Tasks that Vecdo Bot leads still work in Vecdo’s minimum guard, where this computer can make it.'

type Named = Pick<Project, 'id' | 'name' | 'access' | 'computer' | 'keptGuarded'>

/** Names in a sentence, like "Shop, Bank and Atlas", or how many more there are than `most` of them. */
export const named = (names: readonly string[], most = 6): string => {
  const shown = names.slice(0, names.length > most ? most - 1 : most)
  const all = names.length > shown.length ? [...shown, `${names.length - shown.length} more`] : shown
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
}

/** Which projects have it now, in a sentence or two. `isListed`: those that are left out stand right below it. */
export function whoHasFullAccess(projects: readonly Named[], all: boolean, isListed = false): string {
  const those = projects.filter(({ computer }) => !computer)
  const open = those.filter(({ access }) => access === 'full')
  const held = those.filter(({ access }) => access !== 'full')
  const names = (list: readonly Named[]) => named(list.map(({ name }) => name))
  if (all && isListed) return 'Every project has it, also each that you add later, but those that you leave out below.'
  if (all)
    return `Every project has it, also each that you add later${held.length > 0 ? `, but ${names(held)}, where agents work in the data guard` : ''}.`
  if (open.length === 0) return 'No project has it: agents work in the data guard.'
  if (held.length === 0) return `Each of your projects has it now: ${names(open)}. One that you add later does not.`
  return `${open.length} of ${those.length} projects ${open.length === 1 ? 'has' : 'have'} it: ${names(open)}. In the others agents work in the data guard.`
}

/** What changes with it, for the question before: which projects get it by this, by their names, and which do not. */
export function getsFullAccess(projects: readonly Named[]): string {
  const held = projects.filter(({ computer, access }) => !computer && access !== 'full')
  const more = held.filter(({ keptGuarded }) => !keptGuarded).map(({ name }) => name)
  const kept = held.filter(({ keptGuarded }) => keptGuarded).map(({ name }) => name)
  // "Too" only beside one that has it already.
  const too = projects.some(({ computer, access }) => !computer && access === 'full') ? ' too' : ''
  const gets =
    more.length === 0
      ? 'Each project that you add later has it from its first task.'
      : `${named(more)} ${more.length === 1 ? 'gets' : 'get'} it${too}, and so does each project that you add later.`
  return kept.length === 0 ? gets : `${gets} You left out ${named(kept)}.`
}

/**
 * What it means where one of these stays theirs, beside the choice that says where. `web`: the projects that have a web
 * frontend, by their names, or `null` where nobody has looked.
 */
export function staysIn(where: StaysYours, web: readonly string[] | null): string {
  if (where === 'nowhere') return 'Agents do it by themselves where they have Full access.'
  const says = 'only when you ask for exactly that in your own words, each time.'
  if (where === 'all') return `Agents do it ${says}`
  if (web === null) return `Agents do it there ${says} Vecdo finds them in the files of each project.`
  return web.length === 0
    ? `None of your projects has one now. Agents do it there ${says}`
    : `${named(web)}: agents do it there ${says}`
}

/** All that stays theirs, and where, like "deploying in every project". Empty for nothing. `web`: as in `staysIn`. */
export function staysList(fullAccess: FullAccess | undefined, web: readonly string[] | null): string {
  if (!fullAccess) return ''
  const frontends = web === null ? 'in web frontends' : `in web frontends (${named(web) || 'none now'})`
  const parts = (['merge', 'deploy', 'publish'] as const).flatMap((what) => {
    const where = fullAccess[what]
    return where === 'nowhere' ? [] : [`${STAYS[what]} ${where === 'all' ? 'in every project' : frontends}`]
  })
  return named(parts)
}

/** The same in one sentence. Empty for nothing. */
export function staysWords(fullAccess: FullAccess | undefined, web: readonly string[] | null): string {
  const all = staysList(fullAccess, web)
  return all && `Still yours, unless you ask for it in your own words each time: ${all}.`
}

/**
 * What the row of deploying says besides, where a merge may put something live that the user keeps for themselves only
 * once it is there. Empty where merging stays theirs in at least the same places.
 */
export const mergeGoesLive = ({ merge, deploy }: FullAccess): string =>
  moreOf(merge, deploy) === merge
    ? ''
    : 'A merge can go live by itself, like on Vercel: where that is so, keep merging for yourself too.'

/** What stays theirs holds only for what Vecdo sees. */
export const STAYS_SEEN =
  'Vecdo goes by the command that an agent runs, the tool that it uses and the button that it presses. A merge or a deploy inside a script or a program that it cannot read, Vecdo does not see.'

/** How it is now, all of it in words, for the chat of Vecdo Bot and the terminal. */
export const fullAccessWords = (fullAccess: FullAccess, projects: readonly Named[], web: readonly string[]): string =>
  [
    `Full access: ${whoHasFullAccess(projects, fullAccess.all)}`,
    ...(projects.some(({ access, computer }) => access === 'full' && !computer) ? [FULL_ACCESS_MEANS] : []),
    staysWords(fullAccess, web),
    ...(fullAccess.all ? [FULL_ACCESS_KEEPS] : []),
  ]
    .filter(Boolean)
    .join(' ')
