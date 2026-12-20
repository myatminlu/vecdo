import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Attachment, Turn } from '@vecdo/protocol'
import { isElsewhere } from './as-agent.ts'
import { type Attachments, type Kept, notKept } from './attachments.ts'
import type { BrowserTools } from './browser.ts'
import { TurnEnded } from './decisions.ts'
import { notOpened, notThere, openAlone, shownInstead } from './instructions.ts'
import { isWindows } from './platform.ts'
import { type Call, callsIn, type Dialect, dialectOf, UnreadableLine, withoutShell, withoutWay } from './shell.ts'
import type { Store } from './store.ts'

// An agent that runs `open report.pdf` or `open http://localhost:3000` shows its work outside Vecdo: the PDF in the
// user's own browser, the page in another window. As the owner chose on 2026-12-11 (6a), Vecdo shows what such a command
// names itself, while its app is open: a file in the chat and its viewer, a page in the browser of the task. The command
// does not run then. Only what the viewer of the chat shows itself: `open -a Preview report.pdf`, a folder, a program, an
// archive, a script, another kind of address and anything else run as the agent wrote them. In the data guard, an agent
// starts the app that the user asked for by name with run_outside_guard, as `openAlone` in instructions.ts says, like the
// data guard's own instructions: what another app does is outside the guard, so the user decides.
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
  let web = false
  return {
    words,
    /** Whether a word has begun. */
    get begun(): boolean {
      return word !== null
    },
    /**
     * Whether the word so far is an address of the web, in which `?` and `#` are letters. Found once for a word: looking
     * at all of a long word again for each of its letters would hold the engine up.
     */
    get web(): boolean {
      web ||= word !== null && isWeb(word.text)
      return web
    },
    add(text: string, quoted = false) {
      word ??= { text: '', quoted: false }
      word.text += text
      word.quoted ||= quoted
    },
    end() {
      if (word) words.push(word)
      word = null
      web = false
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
      let inside = ''
      let end = i + 1
      for (; end < text.length && text[end] !== '"'; end++) {
        const within = text[end] as string
        // What the shell fills in inside double quotes. A `!` is a letter there for a shell that runs a command.
        if (within === '$' || within === '`') return null
        const next = text[end + 1]
        if (within !== '\\') inside += within
        else if (next === undefined || next === '\n') return null
        // Only in front of these a backslash is taken away. In front of everything else it stays, like in "C:\Users".
        else if (next === '\\' || next === '"' || next === '$' || next === '`') inside += text[++end]
        else inside += within
      }
      if (end >= text.length) return null
      found.add(inside, true)
      i = end
    } else if (c === '\\') {
      const next = text[++i]
      if (next === undefined || next === '\n') return null
      found.add(next, true)
    } else if (c === '~' && !found.begun) {
      // The home of the user, only as `~` and `~/…`: another user's is not known here.
      const next = text[i + 1]
      if (next !== undefined && next !== '/' && next !== ' ' && next !== '\t') return null
      found.add(home)
    } else if ((c === '?' || c === '#' || c === '!') && found.web) found.add(c)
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
    } else if ((c === '?' || c === '#') && found.web) found.add(c)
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
    } else if (/[,;=]/.test(c) && found.web) found.add(c)
    else if (/[\s%^&|<>()!,;=]/.test(c)) return null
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
 * What the viewer of the chat shows itself: a picture, a recording, a PDF, or a text that no system runs. Everything
 * else the system starts, unpacks or opens in an app of its own, like a program, an archive, a script, a project of an
 * editor or a document of Word, also a file without an ending, which macOS runs in Terminal when it is a program: such a
 * file runs as the agent wrote it. In step with `kindOfFile` of the app (apps/desktop/src/renderer/parts/viewer.ts),
 * without the code that is a text there, which Windows runs, like `start app.py`.
 */
const SHOWN =
  /\.(png|jpe?g|gif|webp|svg|mp4|m4v|mov|webm|mp3|m4a|wav|ogg|aac|flac|pdf|txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|sql|diff|patch)$/i

/**
 * A word that says by itself that Vecdo shows it: a page of the web, or a file by its ending, also as `file://`, where
 * what comes after `?` or `#` is no part of the file.
 */
const looksShown = (text: string) =>
  isWeb(text) || SHOWN.test(/^file:/i.test(text) ? text.replace(/[?#].*$/s, '') : text)

/**
 * What a call of an opener names, or `null` when it is none or runs as asked: it has an option, like `open -a Preview`,
 * or it starts a program with its arguments, like `start npm run dev`.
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
  return { program, named }
}

/** What a command line would open in another app, from its text alone. */
export function openedBy(
  text: string,
  dialect: Dialect,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): Opened {
  const plain = plainWords(withoutQuiet(text, dialect), dialect, home)
  if (plain) {
    const alone = namedBy(plain, dialect, platform)
    // Only when every word says by itself that Vecdo shows it. The same words open folders and start programs too, like
    // `open .`, `open build/server` or `start chrome`.
    return alone && alone.named.length > 0 && alone.named.every(looksShown)
      ? { how: 'alone', ...alone }
      : { how: 'usual' }
  }
  for (const call of callsOf(text, dialect)) {
    // What it writes with > or reads with < is nothing that it opens, like the log of `open docs > open.log`.
    const files = [...(call.inputs ?? []), ...(call.outputs ?? [])]
    const words = call.words.filter((word) => !files.includes(word)).map((word) => ({ text: word, quoted: false }))
    const among = namedBy(words, dialect, platform)
    // `cd docs && open .` shows a folder in Finder, as asked.
    if (among?.named.some(looksShown)) return { how: 'among', program: among.program }
  }
  return { how: 'usual' }
}

/**
 * The calls of a command line. None of one that Vecdo cannot read, like one that nests too deep: it goes its usual way,
 * where the rules for the commands of agents ask about it.
 */
function callsOf(text: string, dialect: Dialect): Call[] {
  try {
    return callsIn(text, dialect)
  } catch (error) {
    if (error instanceof UnreadableLine) return []
    throw error
  }
}

/** What keeps a command quiet at its end, in each language, and changes nothing of what it opens. */
const QUIET: Record<Dialect, RegExp> = {
  sh: /\s(?:[12&]?>{1,2} ?\/dev\/null|2>&1)$/,
  powershell: /\s(?:[1-6*]?>{1,2} ?\$null|2>&1|\| ?out-null)$/i,
  cmd: /\s(?:[12]?>{1,2} ?nul|2>&1)$/i,
}

/** The last `;` of a command, and the `&` of sh that lets it run beside the shell. */
const LAST: Record<Dialect, RegExp | null> = { sh: /(?:;|(?<!&)&)$/, powershell: /;$/, cmd: null }

/** As long as such an ending is at most, and as many of them as a command has at most. */
const QUIET_LENGTH = 24
const QUIET_TIMES = 6

/**
 * A command without what only stands at its end and opens nothing else: `2>/dev/null`, a last `;`, and the `&` of sh
 * that lets it run beside the shell. Only the last letters are looked at, a few times: such endings are short, and a
 * long line, like one with thousands of blanks, must not hold the engine up.
 */
function withoutQuiet(text: string, dialect: Dialect): string {
  const last = LAST[dialect]
  let rest = text.trim()
  for (let times = 0; times < QUIET_TIMES; times++) {
    const from = Math.max(0, rest.length - QUIET_LENGTH)
    const end = rest.slice(from)
    let cut = end.replace(QUIET[dialect], '')
    if (last) cut = cut.replace(last, '')
    if (cut === end) break
    rest = (rest.slice(0, from) + cut).trimEnd()
  }
  return rest
}

/**
 * What a word names: a page of the web, or a file by its whole path, with whether the word left its folder to `folder`.
 * `null` for what Vecdo does not show.
 */
export function targetOf(
  named: string,
  folder: string,
  windows = isWindows,
): { page: string } | { file: string; relative: boolean } | null {
  if (isWeb(named)) return { page: named }
  if (/^file:/i.test(named)) {
    // The path that it is, for the copy in the guard: the browser never loads a file.
    try {
      const file = fileURLToPath(named, { windows })
      // `file://server/share/report.pdf` is a path of another computer on Windows, which is not even looked at.
      return isElsewhere(file) ? null : { file, relative: false }
    } catch {
      return null
    }
  }
  // Another kind of address, like mailto: or vscode://, which belongs to another app. `C:\…` is a path.
  if (/^[a-z][a-z0-9+.-]+:/i.test(named)) return null
  // A path of another computer is not even looked at.
  if (isElsewhere(named)) return null
  return { file: resolve(folder, named), relative: !isAbsolute(named) }
}

/** What the agent is told in place of running its command. `shown`: Vecdo showed what it named. */
export interface Instead {
  shown: boolean
  message: string
}

/** A command longer than this is not looked at: whatever it does, it is not one that only opens a file or a page. */
const LONGEST = 16_000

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
    // A command that opens something for the user is short. A very long one is not looked at here.
    if (!this.#browser.appOpen || command.length > LONGEST) return null
    const written = withoutShell(command)
    const text = withoutWay(written, workspace)
    const opened = openedBy(text, dialectOf(command, shell))
    if (opened.how === 'usual') return null
    const { program } = opened
    if (opened.how === 'among') return { shown: false, message: openAlone(program) }
    // Where a name without its folder is: where the CLI says that the command runs, by a whole path, and the folder of
    // the task after a `cd` to it. A CLI that says nothing, like Claude Code, may have gone to another folder with an
    // earlier command.
    const told = folder !== undefined && isAbsolute(folder) ? folder : undefined
    const at = text === written ? told : workspace
    const targets = opened.named.map((named) => targetOf(named, at ?? workspace))
    // One that Vecdo does not show, like `open report.pdf mailto:…`: the whole command runs as written.
    if (targets.some((target) => target === null)) return null

    // The files first, each copied in the data guard, before anything is shown. One that the user sees already from this
    // work, and that has not changed since, is not shown twice, like by an agent that runs its command again after a
    // pause: `copy` is missing then.
    const files: { name: string; from: string; guessed: boolean; copy?: Kept }[] = []
    const shown = this.#shown(turn)
    const forget = () => this.#attachments.forget(files.flatMap(({ copy }) => (copy ? [copy.id] : [])))
    for (const target of targets) {
      if (!target || !('file' in target)) continue
      const guessed = target.relative && at === undefined
      const before = shown.findLast(({ from }) => from === target.file)?.file
      if (before && (await this.#unchanged(target.file, before))) {
        files.push({ name: before.name, from: target.file, guessed })
        continue
      }
      // Whatever goes wrong with the copy, like a disk that is full, is no reason to hold up the command.
      const copy = await this.#attachments.copyOf(target.file).catch((error: unknown) => {
        console.error(`What ${program} names could not be kept for the chat`, error)
        return 'failed' as const
      })
      if (typeof copy !== 'string') files.push({ name: copy.name, from: target.file, guessed, copy })
      else {
        forget()
        // Closed to agents, like the key of the engine: not shown, and not opened in another app either.
        if (copy === 'closed') return { shown: false, message: notOpened(program, notKept(copy, target.file)) }
        // Not in the folder of the task, and nobody said that the command runs there: it may be in another folder, where
        // the command would open it outside Vecdo. With its whole path Vecdo shows it.
        if (copy === 'missing' && guessed) return { shown: false, message: notThere(program, target.file, workspace) }
        // A folder, a file that is too large, one with passwords or keys, or one that is not there: as the agent wrote
        // it, with what is asked about such a command.
        return null
      }
    }
    // The user stopped or paused the turn while its files were copied, which waits for no command that has not run yet:
    // a turn that ended shows nothing more, and the agent runs the command again when its task goes on.
    if (this.#store.findTurn(turn.id)?.status !== 'running') {
      forget()
      throw new TurnEnded()
    }
    for (const { copy, from } of files) {
      if (!copy) continue
      const { path: _copy, ...file } = copy
      this.#store.append(turn, { type: 'file.shown', file, title: null, from })
    }
    const names = files.map(({ name }) => name)
    // The agent hears where a file came from when Vecdo had to take the folder of the task for it.
    const taken = files.filter(({ guessed }) => guessed).map(({ from }) => from)

    // Then the pages, in the browser of the task, like browser_open: a site that is not on this computer is asked.
    const pages: string[] = []
    const caller = { turn, projectId: this.#store.projectOf(turn.chatId) }
    for (const target of targets) {
      if (!target || !('page' in target)) continue
      const result = await this.#browser.call(caller, 'browser_open', { url: target.page })
      const said = result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
      if (result.isError) {
        return { shown: false, message: shownInstead(program, names, pages, { page: target.page, said }, taken) }
      }
      pages.push(said)
    }
    return { shown: true, message: shownInstead(program, names, pages, null, taken) }
  }

  /**
   * The files that the user sees from this work, each with the whole path of its original: those of the turn, and of the
   * turns before it that it goes on with, because they were paused or cut off.
   */
  #shown(turn: Turn): { file: Attachment; from: string }[] {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const turns = this.#store.listTurns(workspaceId).filter(({ chatId }) => chatId === turn.chatId)
    const shown: { file: Attachment; from: string }[] = []
    for (let at = turns.findIndex(({ id }) => id === turn.id); at >= 0; at--) {
      const events = this.#store.readTurn(turns[at]?.id ?? '')
      const own = events.flatMap((event) =>
        event.type === 'file.shown' && event.from ? [{ file: event.file, from: event.from }] : [],
      )
      shown.unshift(...own)
      const [started] = events
      const before = turns[at - 1]?.status
      const goesOn = started?.type === 'turn.started' && (started.resumed || started.byVecdo)
      if (!goesOn || (before !== 'paused' && before !== 'interrupted')) break
    }
    return shown
  }

  /** Whether a file still has the bytes of the copy that the chat keeps of it, looked at in the data guard. */
  async #unchanged(path: string, kept: Attachment): Promise<boolean> {
    const [seen] = await this.#attachments.look([{ path, like: kept }])
    return seen?.kind === 'file' && seen.same
  }
}
