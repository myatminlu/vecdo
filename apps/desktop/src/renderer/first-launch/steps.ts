import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  FAMILY_NAMES,
  type FolderInside,
  type FoundProject,
  type GitAuthor,
  type GithubRepo,
  type LookedFolder,
  secretsIn,
} from '@vecdo/protocol'
import { below, folderOf, lastName, wayFrom } from '../../shared/paths.ts'

// The setup as steps, as the owner chose on 2026-12-31: one question on each screen, so that nobody who has never worked
// with an agent has to find out what to press. First an account, then a folder or git and only what that needs, then how
// much agents may do by themselves, and Start. Nothing is made before Start: until then all of it can be changed.

/** The questions, in this order. */
export const STEPS = ['account', 'project', 'permission'] as const
export type Step = (typeof STEPS)[number]

/** Whose name git writes beside each version, where nobody has said it to git and GitHub is not connected. */
export type Author = GitAuthor

/** What the user begins with. The id is made with the choice, so that a second Start makes nothing twice. */
export type Chosen =
  /** A new empty folder, with git in it or without. */
  | { kind: 'new'; id: string; parent: string; name: string; git: boolean; author: Author | null }
  /** A folder that is there. `connects`: it has no git and gets one. */
  | { kind: 'here'; id: string; path: string; name: string; git: boolean; connects: boolean; author: Author | null }
  /** A repository that is elsewhere, like on GitHub. */
  | { kind: 'clone'; id: string; url: string; parent: string; name: string }

/** The screens of the second step. Each knows what it was opened for, so that Back brings the one before as it was. */
export type Page =
  /** Go on with the project that was used last? */
  | { is: 'last' }
  /** Which of the projects that were found come along. */
  | { is: 'found' }
  /** Just a folder, or with git? */
  | { is: 'how' }
  /** This computer has no git. */
  | { is: 'get-git'; then: 'folder' | 'repos' }
  /** A new folder, or one that is there. */
  | { is: 'folder' }
  /** They chose a folder for many things, like Downloads: which of those in it? `git`: they want one with git. */
  | { is: 'inside'; look: LookedFolder; git: boolean }
  /** The repositories of this computer and of GitHub, with a search. */
  | { is: 'repos' }
  | { is: 'github' }
  /** A new folder with git, in this one, `null` for where new folders go. */
  | { is: 'new'; parent: string | null }
  /** They want git, and this folder has none. */
  | { is: 'no-git'; look: Pick<LookedFolder, 'path' | 'name'> }

/** What of the setup is kept while it is not finished, so that closing the app loses none of it. */
export interface KeptSetup {
  step: Step
  chosen: Chosen | null
  /** Whether agents ask, as the user said it, so that closing the app never gives them the other one. `null`: not yet. */
  way: 'full' | 'ask' | null
}

const KEY = 'vecdo.setup'
const FRESH: KeptSetup = { step: 'account', chosen: null, way: null }

/** `null`: this app never showed the setup, or it is finished. */
export function readSetup(): KeptSetup | null {
  let text: string | null
  try {
    text = localStorage.getItem(KEY)
  } catch {
    return null
  }
  if (text === null) return null
  try {
    const { step, chosen, way } = JSON.parse(text) as Record<string, unknown>
    return {
      step: STEPS.find((one) => one === step) ?? FRESH.step,
      chosen: chosenOf(chosen),
      way: way === 'ask' || way === 'full' ? way : null,
    }
  } catch {
    return FRESH
  }
}

export function keepSetup(setup: KeptSetup): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(setup))
  } catch {
    // It only is not there after the app was closed.
  }
}

/** The setup is finished: this app never shows it again. */
export function forgetSetup(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // The engine says that it is finished, too.
  }
}

/** A choice as it was kept, `null` when anything of it is not what this version writes. */
function chosenOf(kept: unknown): Chosen | null {
  if (typeof kept !== 'object' || kept === null) return null
  const one = kept as Record<string, unknown>
  const text = (key: string) => (typeof one[key] === 'string' ? (one[key] as string) : null)
  const [id, name, parent, path, url] = [text('id'), text('name'), text('parent'), text('path'), text('url')]
  const said = one.author as Record<string, unknown> | null | undefined
  const author =
    typeof said?.name === 'string' && typeof said.email === 'string' ? { name: said.name, email: said.email } : null
  if (!id || !name) return null
  if (one.kind === 'new' && parent) return { kind: 'new', id, parent, name, git: one.git === true, author }
  if (one.kind === 'here' && path)
    return { kind: 'here', id, path, name, git: one.git === true, connects: one.connects === true, author }
  if (one.kind === 'clone' && url && parent) return { kind: 'clone', id, url, parent, name }
  return null
}

/** The whole path of what was chosen. */
export const pathOf = (chosen: Chosen): string =>
  chosen.kind === 'here' ? chosen.path : below(chosen.parent, chosen.name)

/** With Start this folder gets git of its own. */
export const getsItsGit = (chosen: Chosen): boolean =>
  chosen.kind === 'new' ? chosen.git : chosen.kind === 'here' && chosen.connects

/** The screen on which such a choice is made, so that what is wrong with it can be put right there. */
export function pageOf(chosen: Chosen): Page {
  if (chosen.kind === 'clone') return { is: 'repos' }
  if (chosen.kind === 'new') return chosen.git ? { is: 'new', parent: chosen.parent } : { is: 'folder' }
  return chosen.connects ? { is: 'no-git', look: { path: chosen.path, name: chosen.name } } : { is: 'how' }
}

/** Where the setup begins or goes on: nobody comes to a later question without what the ones before it asked for. */
export const stepNow = (step: Step, { account, chosen }: { account: boolean; chosen: boolean }): Step =>
  step === 'account' || !account ? 'account' : step === 'permission' && !chosen ? 'project' : step

/** Who works, as a newcomer knows it: the account that they connected, while it is only one. */
const WORKS: Partial<Record<Account['family'], string>> = { ...FAMILY_NAMES, codex: 'ChatGPT', antigravity: 'Gemini' }
export function whoWorks(families: readonly Account['family'][]): { at: string; in: string } {
  const [one, other] = [...new Set(families)]
  const name = one && !other ? WORKS[one] : undefined
  return { at: name ?? 'The AI', in: name ?? 'the AI' }
}

// ---- New folders ----

export const FIRST_NAME = 'my-first-project'

/** Folders for all kinds of things, or for programs, in which Vecdo makes none by itself. */
const NO_PLACE = /^(?:desktop|documents|downloads|library|appdata|onedrive.*|icloud.*|dropbox.*|\..*)$/i

/**
 * Where a new folder goes: beside the project that was used last, where the user keeps projects, else into "Projects" in
 * their home folder, which nobody has to choose and which macOS asks nothing about.
 */
export function placeForNew(found: readonly Pick<FoundProject, 'path' | 'lastUsedAt'>[], home: string): string {
  const last = found.toSorted((a, b) => b.lastUsedAt - a.lastUsedAt)[0]
  const parent = last && folderOf(last.path)
  const way = parent ? wayFrom(home, parent) : null
  return parent && way && !way.split('/').some((name) => NO_PLACE.test(name)) ? parent : below(home, 'Projects')
}

/** Names that Windows keeps for itself, also with an ending. */
const OF_WINDOWS = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i

/** Why a folder cannot be called so, on any system, because its repository may come to another one. */
export function nameProblem(name: string): string | null {
  const wanted = name.trim()
  if (!wanted) return 'Give the folder a name.'
  if (/[\\/:*?"<>|\p{Cc}]/u.test(wanted)) return 'A name cannot have any of these signs: / \\ : * ? " < > |'
  if (wanted.startsWith('.')) return 'A folder whose name begins with a dot is hidden. Take another name.'
  if (wanted.endsWith('.')) return 'A name cannot end with a dot.'
  if (OF_WINDOWS.test(wanted)) return 'Windows keeps this name for itself. Take another one.'
  if (wanted.length > 100) return 'This name is too long.'
  return null
}

/** So many names are tried before the user has to find one. */
const TRIES = 50

/**
 * A name that is free in a folder: the one that is wanted, or `-2` and so on after it. `empty`: a folder of that name with
 * nothing in it is as good as a new one, which a clone does not take.
 */
export async function freeName(client: EngineClient, parent: string, wanted: string, empty = true): Promise<string> {
  for (let n = 1; n <= TRIES; n += 1) {
    const name = n === 1 ? wanted : `${wanted}-${n}`
    const there = await client.request('folder.look', { path: below(parent, name) }).catch(() => undefined)
    if (there === null || (empty && there?.empty && !there.git)) return name
  }
  return wanted
}

// ---- A folder of this computer ----

/** What follows when the user chose a folder: why not, which of those in it, whether it gets git, or it is chosen. */
export type Next =
  | { is: 'closed'; why: string }
  | { is: 'page'; page: Extract<Page, { is: 'inside' | 'no-git' }> }
  | { is: 'chosen'; chosen: Extract<Chosen, { kind: 'here' }> }

/** `git`: the user wants a folder with git. */
export function afterLook(look: LookedFolder, git: boolean): Next {
  if (look.closed) return { is: 'closed', why: `${look.name} cannot be a project: ${look.closed}. Choose another one.` }
  if (look.holds) return { is: 'page', page: { is: 'inside', look, git } }
  if (git && !look.git) return { is: 'page', page: { is: 'no-git', look: { path: look.path, name: look.name } } }
  return { is: 'chosen', chosen: here(look) }
}

/** A folder of this computer as it is. */
export const here = ({ path, name, git }: Pick<LookedFolder, 'path' | 'name' | 'git'>): ReturnType<typeof hereWith> =>
  hereWith({ path, name, git, connects: false, author: null })
const hereWith = (of: Omit<Extract<Chosen, { kind: 'here' }>, 'kind' | 'id'>) => ({
  kind: 'here' as const,
  id: crypto.randomUUID(),
  ...of,
})

/** So many folders are shown before "Show more". */
export const SHOWN_FOLDERS = 4

/** Which of the folders is ticked at first: the newest with code, and with git where that is wanted. `null`: a new one. */
export const likely = (folders: readonly FolderInside[], git: boolean): FolderInside | null =>
  (git ? folders.find((folder) => folder.git) : undefined) ??
  folders.find((folder) => folder.git || folder.hasCode) ??
  null

/** "in Downloads", and what people say of the desktop. */
export const inPlace = (name: string) => (name === 'Desktop' ? 'on your Desktop' : `in ${name}`)

// ---- Repositories ----

export interface RepoRow {
  key: string
  name: string
  /** Where it is, like "On this Mac" or "GitHub, private". */
  where: 'here' | 'github' | 'private' | 'address'
  /** When it was last used or pushed to, 0 where nobody knows. */
  at: number
  /** Of one on this computer. */
  path?: string
  /** Of one elsewhere. */
  url?: string
  /** What stands under the pointer: its path or its address. */
  title: string
}

/** The host, the owner and the name in the address of a repository, also in one without `https://`, as people copy it. */
const ADDRESS =
  /^(?:(?:https?|ssh|git):\/\/)?(?:[\w.+-]+@)?((?:[\w-]+\.)+[a-z]{2,}|\d+(?:\.\d+){3}|localhost)(?::\d+)?[:/]([^\s?#]*\/)?([^/\s?#]+?)(?:\.git)?\/?$/i
/** Where one name alone is a person or a team, and no repository. */
const HAS_OWNERS = /^(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/i

/** An address with a password or a token in it: the setup keeps what is chosen, so it takes none of these. */
export const hasPassword = (words: string): boolean =>
  /^\s*[a-z]+:\/\/[^/\s@]*:[^/\s]*@/i.test(words) || secretsIn(words).length > 0

/** Words that are the address of a repository. */
export function typedAddress(words: string): { host: string; name: string; url: string } | null {
  const typed = words.trim()
  const [, host, owner, name] = ADDRESS.exec(typed) ?? []
  if (!host || !name || (!owner && HAS_OWNERS.test(host)) || hasPassword(typed)) return null
  // With `ssh://` and the like, or as git over ssh writes it: `git@github.com:me/shop.git`.
  const isWhole = /^(?:[a-z]+:\/\/|[^/\s]+:(?!\d+\/))/i.test(typed)
  return { host, name, url: isWhole ? typed : `https://${typed}` }
}

/** So many are shown of a search at most. Who has more types a part of the name. */
export const MOST_REPOS = 200

/**
 * What the search finds, the last used first: the repositories of this computer and those of GitHub, each with where it
 * is, also when both have the same one. An address is itself.
 */
export function repoRows(
  found: readonly Pick<FoundProject, 'name' | 'path' | 'lastUsedAt'>[],
  github: readonly GithubRepo[],
  words: string,
): RepoRow[] {
  const address = typedAddress(words)
  if (address) {
    const { host, name, url } = address
    const known = github.find((repo) => sameRepo(repo.url, url))
    return known ? [ofGithub(known)] : [{ key: url, name, where: 'address', at: 0, url, title: host }]
  }
  const parts = words.toLowerCase().split(/\s+/).filter(Boolean)
  return [
    ...found.map(
      ({ name, path, lastUsedAt }): RepoRow => ({ key: path, name, where: 'here', at: lastUsedAt, path, title: path }),
    ),
    ...github.map(ofGithub),
  ]
    .filter(({ name }) => parts.every((part) => name.toLowerCase().includes(part)))
    .toSorted((a, b) => b.at - a.at)
}

const ofGithub = ({ name, url, private: isPrivate, pushedAt }: GithubRepo): RepoRow => ({
  ...{ key: url, name, where: isPrivate ? 'private' : 'github', at: pushedAt, url, title: url },
})

const plain = (url: string) =>
  url
    .toLowerCase()
    .replace(/^[a-z]+:\/\/(?:[^@/]*@)?|^[\w.+-]+@/, '')
    .replace(':', '/')
    .replace(/(?:\.git)?\/*$/, '')
const sameRepo = (one: string, other: string) => plain(one) === plain(other)

/** The folder of a repository, as git calls it: "shop" of "me/shop". */
export const folderName = (name: string) => lastName(name) || name
