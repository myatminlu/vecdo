import { homedir } from 'node:os'
import { basename, isAbsolute, relative, resolve } from 'node:path'
import { type Project, STAYS, type Stays } from '@vecdo/protocol'
import { type Critical, fateOf } from './full-permission.ts'
import type { Concern } from './policy.ts'
import { remotesOf, repositoryNamed } from './remotes.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { WebFrontends } from './web-frontend.ts'

// What the user keeps for themselves however freely agents work (`Settings.fullAccess`), as the owner asked on
// 2026-12-29: merging, deploying or publishing, in web frontends or in every project. This is the one place that says
// whether something is that, and whatever could do it asks here right before: a command, a tool, a button of a site, the
// Decider, a merge of the engine itself and the order to finish everything. Neither Full access nor "Always allow", a
// question that they do not want, nor words that name nothing let it go: only their own words for exactly this, and their
// own answer to it.
//
// It goes by what the engine finds itself, never by what an agent says, and rather once too often: what cannot be told is
// kept for them. What a script hides that Vecdo cannot read it does not see, here as everywhere.

/** What the check of their words has to know of it, after why it is theirs (their-words.ts). */
export const ONLY_THEIR_WORDS =
  'They chose that in the settings, so words that only speak of everything, of going on or of finishing do not ask for it. They have to ask for this step itself, like “merge it” to the agent of this very task, or with its project, its number or its version.'

const OF: Partial<Record<Critical, readonly Stays[]>> = {
  main: ['merge'],
  deploy: ['deploy'],
  publish: ['publish'],
  hidden: ['merge', 'deploy', 'publish'],
}
/** What changes only this computer. That it reaches a server later is asked by itself. */
const HERE = new Set(['Work directly on the main branch?', 'Change your own checkout of the project?'])
/** What overwrites branches on the server: that of the task alone where Vecdo can tell what goes (`Concern.goes`). */
const OVERWRITES = new Set(['Push and overwrite what is on the server?', 'Delete or overwrite branches on the server?'])
/** Branches from which something goes live, by their names, so that a push there deploys. */
const LIVE = /(?<![\w-])(?:prod(?:uction)?|live|staging|deploy(?:ment)?s?|gh-pages|release[/-][\w.-]+)(?![\w-])/i
/** A tag, from which a release is made. */
const TAG = /\s--(?:follow-)?tags\b|refs\/tags\/|(?<![\w./-])v?\d+\.\d+(?:\.\d+)?(?![\w/])/

/** What of these something is, by why it would stay the user's with full permission. */
export const staysOfKinds = (kinds: readonly Critical[], says = ''): Stays[] => [
  ...new Set(
    kinds.flatMap((kind): Stays[] => [
      ...(OF[kind] ?? []),
      ...(kind === 'main' && LIVE.test(says) ? ['deploy' as const] : []),
      ...(kind === 'main' && TAG.test(says) ? ['publish' as const] : []),
    ]),
  ),
]

/** The same of one thing that a command does. `held`: it runs in the data guard. */
export function staysOfConcern(concern: Concern, held: boolean, line: string): Stays[] {
  const { title, goes, never, rule = line } = concern
  if (HERE.has(title) || (OVERWRITES.has(title) && goes && !never)) return []
  if (OVERWRITES.has(title)) return staysOfKinds(['main'], rule)
  const fate = fateOf(concern, held)
  return fate.does === 'critical' ? staysOfKinds([fate.kind], rule) : []
}

/** What says which repository something is about: a line, or the arguments of a tool, and where it would run. */
interface Says {
  text?: string
  /** From the folder of the task, or the whole path of another place (`placeIn` in decisions.ts). */
  folder?: string | null
}

/** All that they may keep for themselves. */
export const EVERY = Object.keys(STAYS) as Stays[]
/** Whether they keep anything for themselves at all. */
export const keepsAny = (store: Store): boolean => EVERY.some((kind) => store.fullAccess()[kind] !== 'nowhere')
const frontends = new WebFrontends()

/**
 * Why something stays the user's in the task of a chat, in a sentence for them, `null` where they let agents do it by
 * themselves. `kinds`: what it is of these.
 */
export function staysTheirs(store: Store, chatId: string, kinds: readonly Stays[], says: Says = {}): string | null {
  const set = store.fullAccess()
  const everywhere = kinds.find((kind) => set[kind] === 'all')
  if (everywhere) return `You keep ${STAYS[everywhere]} for yourself, in every project.`
  const kind = kinds.find((one) => set[one] === 'web')
  const web = kind && webIn(store, chatId, says)
  return web ? `You keep ${STAYS[kind]} for yourself in web frontends, and ${web}` : null
}

/** The projects that have a web frontend, with what says so. After each the engine goes on with what waits meanwhile. */
export async function webProjects(store: Store): Promise<{ projectId: string; name: string; by: string }[]> {
  const found: { projectId: string; name: string; by: string }[] = []
  for (const { id, name, path, computer } of store.listProjects()) {
    const by = computer ? null : frontends.of(path)
    if (by) found.push({ projectId: id, name, by })
    await new Promise((resolve) => setImmediate(resolve))
  }
  return found
}

/** What of it stays theirs in the task of a chat, for its agent before it begins (instructions.ts), `null` for nothing. */
export function staysTold(store: Store, chatId: string): string | null {
  const kinds = EVERY.filter((kind) => staysTheirs(store, chatId, [kind]) !== null)
  return kinds.map((kind) => STAYS[kind]).join(', and ') || null
}

/** Why something in a task is about a web frontend, as the end of a sentence, `null` where nothing says so. */
function webIn(store: Store, chatId: string, { text = '', folder = null }: Says): string | null {
  const task = store.getWorkspace(store.getChat(chatId).workspaceId)
  const project = store.getProject(task.projectId)
  const isOne = (name: string, by: string) => `“${inLine(name, 80)}” is one: ${by}.`
  const at = project.computer ? null : frontends.of(project.path)
  if (at) return isOne(project.name, at)
  // Its own folders may have one already that is not in the project yet, or a repository beside it.
  for (const path of [task.path, ...task.repositories.map((one) => one.path)]) {
    const by = frontends.of(path, true)
    if (by) return isOne(path === task.path ? project.name : basename(path), by)
  }
  // Another project, which this one names, or in whose folder it would run.
  const others = store.listProjects().filter(({ id, computer }) => id !== project.id && !computer)
  const places = [...(folder !== null && isAbsolute(folder) ? [folder] : []), ...placesIn(text, task.path)]
  for (const other of others) {
    if (!places.some((place) => isWithin(place, other.path)) && !names(text, other)) continue
    const by = frontends.of(other.path)
    if (by) return isOne(other.name, by)
  }
  // Or one that is no project, whose files say it where they are here, and else nothing does.
  const known = [project, ...others]
  const place = places.find((one) => !known.some(({ path }) => isWithin(one, path)) && !isWithin(one, task.path))
  const by = place && frontends.of(place)
  if (by) return isOne(place, by)
  const all = new Set(known.flatMap(({ path }) => repositoriesAt(path)))
  const unknown = repositoriesIn(text).find((repository) => !all.has(repository))
  if (unknown) return `Vecdo cannot tell whether ${inLine(unknown, 100)} is one.`
  // There a pull request has only an id, which says nothing of its repository, and so has a repository its number.
  return /\bgraphql\b|(?<![\w.-])repositories\/\d/i.test(text)
    ? 'Vecdo cannot tell which repository this is about.'
    : null
}

const isWithin = (path: string, folder: string): boolean => {
  const inside = relative(folder, path)
  return !inside.startsWith('..') && !isAbsolute(inside)
}

/** The folders that a line goes to, as whole paths. */
const placesIn = (text: string, from: string): string[] =>
  [
    ...text.matchAll(
      /(?:(?<![\w-])cd|\s-C|\s--(?:cwd|dir|prefix|git-dir|work-tree))[=\s]+(?:"([^"]+)"|'([^']+)'|([^\s"';&|]+))/g,
    ),
  ].map(([, double, single, plain]) =>
    resolve(from, (double ?? single ?? plain ?? '').replace(/^~(?=\/|$)/, homedir())),
  )

/** How a line names a repository on a server. */
const REPOSITORIES = [
  // As gh takes it, also right behind its option (`OPTION`), and as the API of GitHub has it.
  /\bGH_REPO=["']?(?:(?<host>[\w-]+(?:\.[\w-]+)+)\/)?(?<name>[\w.-]+\/[\w.-]+)/g,
  /(?<![\w.-])repos\/(?<name>[\w.-]+\/[\w.-]+)/g,
  // By its address, also with a name for the host that only the settings of ssh know, and by that of a page of it.
  /(?<!\bapi\.)(?<host>github\.com|gitlab\.com|bitbucket\.org)[/:](?<name>[\w.-]+\/[\w.-]+)/gi,
  /\bgit@(?<host>[\w.-]+)[/:](?<name>[\w.-]+\/[\w.-]+)/g,
  /:\/\/(?:[^\s"'/@]+@)?(?<host>[\w.-]+)(?::\d+)?\/(?<name>[\w.-]+\/[\w.-]+\.git)(?![\w-])/g,
]

const OPTION =
  /(?:^|\s)(?:--repo[=\s]+|-[a-z]*R[=\s]*)["']?(?:(?<host>[\w-]+(?:\.[\w-]+)+)\/)?(?<name>[\w.-]+\/[\w.-]+)/g
/** Whether -R of a command is about folders, and not of gh, where such a program is only named, like in a title. */
const isOfFolders = (command: string): boolean => {
  const [, program] = /(?:^|[\s/])(cp|scp|rsync|ls|chmod|chown|chgrp|grep|diff|gh|glab)(?=\s|$)/.exec(command) ?? []
  return program !== undefined && program !== 'gh' && program !== 'glab'
}

/** The repositories that a line or the arguments of a tool name, as `remotesOf` gives them. */
function repositoriesIn(text: string): string[] {
  const [, owner] = /"(?:owner|org|organization)"\s*:\s*"([\w.-]+)"/.exec(text) ?? []
  const [, repo] = /"repo(?:sitory)?(?:_?name)?"\s*:\s*"([\w.-]+(?:\/[\w.-]+)?)"/i.exec(text) ?? []
  const given = repo && (repo.includes('/') ? repo : owner && `${owner}/${repo}`)
  const byOption = text
    .split(/[\n;|&()`]/)
    .flatMap((command) => (isOfFolders(command) ? [] : [...command.matchAll(OPTION)]))
  const named = [...byOption, ...REPOSITORIES.flatMap((pattern) => [...text.matchAll(pattern)])].map(
    ({ groups = {} }) => [groups.host, groups.name].filter(Boolean).join('/'),
  )
  return [...named, ...(given ? [given] : [])].map(repositoryNamed)
}

/** The repositories on a server that a folder has as its remotes. */
const repositoriesAt = (path: string): string[] => remotesOf(path).map(({ repository }) => repository)

/** Whether a text names a project: by its name, its folder or its repository. */
function names(text: string, { name, path }: Project): boolean {
  const said = text.toLowerCase()
  return [name, basename(path), ...repositoriesAt(path).flatMap((one) => [one, one.split('/').at(-1) ?? ''])]
    .map((one) => one.trim().toLowerCase())
    .some((one) => one.length > 2 && isWord(said, one))
}

/** Whether something stands in a text as a word of its own, not as a part of another one. */
function isWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    const [before = ' ', after = ' '] = [text[at - 1], text[at + word.length]]
    if (!/[\p{L}\p{N}_-]/u.test(before) && !/[\p{L}\p{N}_-]/u.test(after)) return true
  }
  return false
}
