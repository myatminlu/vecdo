import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Turn } from '@vecdo/protocol'
import { isElsewhere } from './as-agent.ts'
import { type Attachments, type Kept, notKept } from './attachments.ts'
import type { BrowserTools } from './browser.ts'
import { openAlone, shownInstead } from './instructions.ts'
import { callsIn, type Dialect, dialectOf, withoutShell, withoutWay } from './shell.ts'
import type { Store } from './store.ts'

// An agent that runs `open report.pdf` or `open http://localhost:3000` shows its work outside Vecdo: the PDF in the
// user's own browser, the page in another window. As the owner chose on 2026-12-11 (6a), Vecdo shows what such a command
// names itself, while its app is open: a file in the chat and its viewer, a page in the browser of the task. The command
// does not run then. `open -a Preview report.pdf`, a folder, another kind of address and anything else run as the agent
// wrote them.
//
// The engine runs outside the data guard, so it never looks at the file that the agent named: the file is copied in the
// guard, like for show_file, which keeps what is closed to agents out of the chat, also behind a link, a hard link or a
// link that is changed meanwhile. And a file never goes to the browser: `file://` is read as the path it is.

/** A word of a command line: what it says, and whether it stood in quotes. */
export interface Word {
  text: string
  quoted: boolean
}

/** What a command line would open in another app. */
export type Opened =
  /** Nothing that Vecdo shows itself: the command goes its usual way. */
  | { how: 'usual' }
  /** The whole command is one call that names what it opens, word for word. */
  | { how: 'alone'; program: string; named: string[] }
  /** Such a call among others, or one whose words the shell fills in: the engine cannot know what it would open. */
  | { how: 'among'; program: string }

/**
 * The words of a command line that is one plain call, in which every word says what it is: no variable, substitution,
 * pattern, pipe, redirection or second command. `null` for everything else.
 */
export function plainWords(text: string, dialect: Dialect, home = homedir()): Word[] | null {
  if (dialect === 'powershell') return plainPowerShell(text)
  if (dialect === 'cmd') return plainCmd(text)
  return plainSh(text, home)
}

const isWeb = (text: string) => /^https?:\/\//i.test(text)

/** Collects words, of which each may be made of bare and quoted parts, like `"My Files"/a.pdf`. */
function wordsOf() {
  const words: Word[] = []
  let word: Word | null = null
  return {
    words,
    get now(): string | null {
      return word?.text ?? null
    },
    add(text: string, quoted = false) {
      word ??= { text: '', quoted: false }
      word.text += text
      word.quoted ||= quoted
    },
    end() {
      if (word) words.push(word)
      word = null
    },
  }
}

function plainSh(text: string, home: string): Word[] | null {
  const found = wordsOf()
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string
    if (c === ' ' || c === '\t') found.end()
    else if (c === "'") {
      const end = text.indexOf("'", i + 1)
      if (end < 0) return null
      found.add(text.slice(i + 1, end), true)
      i = end
    } else if (c === '"') {
      const end = text.indexOf('"', i + 1)
      const inside = end < 0 ? null : text.slice(i + 1, end)
      // What the shell fills in or reads its own way inside double quotes.
      if (inside === null || /[$`\\!]/.test(inside)) return null
      found.add(inside, true)
      i = end
    } else if (c === '\\') {
      const next = text[++i]
      if (next === undefined || next === '\n') return null
      found.add(next, true)
    } else if (c === '~' && found.now === null) {
      // The home of the user, only as `~` and `~/…`: another user's is not known here.
      const next = text[i + 1]
      if (next !== undefined && next !== '/' && next !== ' ' && next !== '\t') return null
      found.add(home)
    } else if ((c === '?' || c === '#') && found.now !== null && isWeb(found.now)) found.add(c)
    else if (/[\s$`|&;<>(){}[\]*?!#]/.test(c)) return null
    else found.add(c)
  }
  found.end()
  return found.words
}

function plainPowerShell(text: string): Word[] | null {
  const found = wordsOf()
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string
    if (c === ' ' || c === '\t') found.end()
    else if (c === "'") {
      // Two of them inside are one.
      let end = i + 1
      let inside = ''
      for (; end < text.length; end++) {
        if (text[end] !== "'") inside += text[end]
        else if (text[end + 1] === "'") {
          inside += "'"
          end++
        } else break
      }
      if (end >= text.length) return null
      found.add(inside, true)
      i = end
    } else if (c === '"') {
      const end = text.indexOf('"', i + 1)
      const inside = end < 0 ? null : text.slice(i + 1, end)
      if (inside === null || /[$`]/.test(inside) || text[end + 1] === '"') return null
      found.add(inside, true)
      i = end
    } else if ((c === '?' || c === '#') && found.now !== null && isWeb(found.now)) found.add(c)
    else if (/[\s$`|&;<>(){}[\]*?!#@,~]/.test(c)) return null
    else found.add(c)
  }
  found.end()
  return found.words
}

function plainCmd(text: string): Word[] | null {
  const found = wordsOf()
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string
    if (c === ' ' || c === '\t') found.end()
    else if (c === '"') {
      const end = text.indexOf('"', i + 1)
      const inside = end < 0 ? null : text.slice(i + 1, end)
      if (inside === null || /[%!]/.test(inside)) return null
      found.add(inside, true)
      i = end
    } else if (/[\s%^&|<>()!,;=]/.test(c)) return null
    else found.add(c)
  }
  found.end()
  return found.words
}

/**
 * The name of the program of a call when it opens things in the app of the system for them, or `null`. Only by its own
 * name or from where the system has it: `./open` is a program of the project.
 */
function openerOf(word: string, dialect: Dialect, platform: NodeJS.Platform): string | null {
  if (platform === 'win32') {
    const name = word.toLowerCase().replace(/\.exe$/, '')
    const bare = name.replace(/^[a-z]:\\windows\\/, '')
    if (bare === 'explorer') return 'explorer'
    if (dialect === 'powershell') {
      if (name === 'invoke-item' || name === 'ii') return 'Invoke-Item'
      if (name === 'start-process' || name === 'start' || name === 'saps') return 'Start-Process'
      return null
    }
    return name === 'start' ? 'start' : null
  }
  if (dialect !== 'sh') return null
  const name = word.replace(/^\/(usr\/)?bin\//, '')
  if (name === 'open') return 'open'
  return platform !== 'darwin' && name === 'xdg-open' ? 'xdg-open' : null
}

/**
 * What the system starts, puts in place or opens in an app of its own instead of showing it, like a program, a disk
 * image or a project of Xcode: such a file runs as the agent wrote it.
 */
const NOT_SHOWN =
  /\.(exe|com|bat|cmd|ps1|msi|msix|lnk|vbs|wsf|scr|reg|app|dmg|pkg|iso|command|tool|workflow|action|terminal|webloc|inetloc|url|desktop|appimage|deb|rpm|xcodeproj|xcworkspace|playground)$/i

/** A word that says by itself that it is a page of the web or a document. */
const looksShown = (text: string) =>
  isWeb(text) || /^file:\/\//i.test(text) || (/\.[a-z0-9]{1,12}$/i.test(text) && !NOT_SHOWN.test(text))

/**
 * What a call of an opener names, or `null` when Vecdo does not show it: it has an option, like `open -a Preview`, which
 * runs as asked; it starts a program with its arguments, like `start npm run dev`; or it names nothing.
 */
function namedBy(
  words: Word[],
  dialect: Dialect,
  platform: NodeJS.Platform,
): { program: string; named: string[] } | null {
  const [first, ...args] = words
  const program = first && !first.quoted ? openerOf(first.text, dialect, platform) : null
  if (!program) return null
  let named: string[] = []
  if (platform !== 'win32') {
    let options = true
    for (const { text } of args) {
      if (options && text === '--') options = false
      else if (options && text.startsWith('-')) return null
      else named.push(text)
    }
  } else if (program === 'Invoke-Item') {
    for (let i = 0; i < args.length; i++) {
      const text = args[i]?.text ?? ''
      // `-Path report.pdf` names it like `report.pdf` alone. Any other option runs as asked.
      if (/^-(literal)?path$/i.test(text)) continue
      if (text.startsWith('-')) return null
      named.push(text)
    }
  } else {
    // The first word of `start` in quotes is the title of a window, never what it opens. From Git Bash it reaches
    // `start` in quotes only when it is empty or has a space.
    const [title] = args
    const titled = dialect === 'cmd' ? title?.quoted || title?.text === '' : title && /^$|\s/.test(title.text)
    const rest = program === 'start' && titled ? args.slice(1) : args
    const file = rest.filter(({ text }) => !/^-filepath$/i.test(text))
    // `/b`, `/select,…` or `-Verb`: an option. But `/c/Users/…` is a path of Git Bash.
    if (file.some(({ text }) => /^\/{1,2}[a-z]+(,.*)?$/i.test(text) || /^-[a-z]/i.test(text))) return null
    // More than one word starts a program with its arguments, like `start npm run dev`.
    if (file.length !== 1) return null
    named = file.map(({ text }) => text)
  }
  if (named.length === 0 || named.some((text) => NOT_SHOWN.test(text))) return null
  // On Windows the same words start programs too, like `start chrome`: only what says that it is a page or a document.
  if (platform === 'win32' && !named.every(looksShown)) return null
  return { program, named }
}

/** What a command line would open in another app, from its text alone. */
export function openedBy(
  text: string,
  dialect: Dialect,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): Opened {
  const plain = plainWords(text.trim(), dialect, home)
  if (plain) {
    const alone = namedBy(plain, dialect, platform)
    return alone ? { how: 'alone', ...alone } : { how: 'usual' }
  }
  for (const call of callsIn(text, dialect)) {
    const words = call.words.map((word) => ({ text: word, quoted: false }))
    const among = namedBy(words, dialect, platform)
    // Only what clearly is a page or a document: `cd docs && open .` shows a folder in Finder, as asked.
    if (among?.named.some(looksShown)) return { how: 'among', program: among.program }
  }
  return { how: 'usual' }
}

/** What a word names: a page of the web, or a file by its whole path. `null` for what Vecdo does not show. */
export function targetOf(named: string, folder: string): { page: string } | { file: string } | null {
  if (isWeb(named)) return { page: named }
  if (/^file:/i.test(named)) {
    // The path that it is, for the copy in the guard: the browser never loads a file.
    try {
      return { file: fileURLToPath(named) }
    } catch {
      return null
    }
  }
  // Another kind of address, like mailto: or vscode://, which belongs to another app. `C:\…` is a path.
  if (/^[a-z][a-z0-9+.-]+:/i.test(named)) return null
  // A path of another computer is not even looked at.
  if (isElsewhere(named)) return null
  return { file: resolve(folder, named) }
}

/** What the agent is told in place of running its command. `shown`: Vecdo showed what it named. */
export interface Instead {
  shown: boolean
  message: string
}

export class OpenHere {
  readonly #store: Store
  readonly #attachments: Attachments
  readonly #browser: BrowserTools

  constructor(parts: { store: Store; attachments: Attachments; browser: BrowserTools }) {
    this.#store = parts.store
    this.#attachments = parts.attachments
    this.#browser = parts.browser
  }

  /**
   * Shows in Vecdo what a command of an agent would open in another app, and gives what the agent is told in place of
   * running it. `null`: the command goes its usual way, like every command while the app of Vecdo is not open, where
   * there is no viewer and no browser to show it in. `workspace`: the folder of the task; `folder`: where the command
   * runs, when the CLI says it.
   */
  async instead(
    turn: Turn,
    command: string,
    workspace: string,
    folder?: string,
    shell: Dialect = 'sh',
  ): Promise<Instead | null> {
    if (!this.#browser.appOpen) return null
    const opened = openedBy(withoutWay(withoutShell(command), workspace), dialectOf(command, shell))
    if (opened.how === 'usual') return null
    const { program } = opened
    if (opened.how === 'among') return { shown: false, message: openAlone(program) }
    const targets = opened.named.map((named) => targetOf(named, folder ?? workspace))
    // One that Vecdo does not show, like `open report.pdf mailto:…`: the whole command runs as written.
    if (targets.some((target) => target === null)) return null

    // The files first, each copied in the data guard, before anything is shown.
    const kept: { file: Kept; from: string }[] = []
    const forget = () => this.#attachments.forget(kept.map(({ file }) => file.id))
    for (const target of targets) {
      if (!target || !('file' in target)) continue
      // Whatever goes wrong with the copy, like a disk that is full, is no reason to hold up the command.
      const file = await this.#attachments.tryKeepFile(target.file).catch((error: unknown) => {
        console.error(`What ${program} names could not be kept for the chat`, error)
        return 'failed' as const
      })
      if (typeof file !== 'string') kept.push({ file, from: target.file })
      else {
        forget()
        // Closed to agents, like the key of the engine: not shown, and not opened in another app either.
        if (file === 'closed')
          return { shown: false, message: `${notKept(file, target.file)}. ${program} did not run.` }
        // A folder, a file that is too large or one that is not there: as the agent wrote it.
        return null
      }
    }
    for (const { file, from } of kept) {
      const { path: _copy, ...shown } = file
      this.#store.append(turn, { type: 'file.shown', file: shown, title: null, from })
    }
    const files = kept.map(({ file }) => file.name)

    // Then the pages, in the browser of the task, like browser_open: a site that is not on this computer is asked.
    const pages: string[] = []
    const caller = { turn, projectId: this.#store.projectOf(turn.chatId) }
    for (const target of targets) {
      if (!target || !('page' in target)) continue
      const result = await this.#browser.call(caller, 'browser_open', { url: target.page })
      const said = result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
      if (result.isError) {
        return { shown: false, message: shownInstead(program, files, pages, `${target.page} did not open: ${said}`) }
      }
      pages.push(said)
    }
    return { shown: true, message: shownInstead(program, files, pages, null) }
  }
}
