import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename } from 'node:path'
import { isSecretFile } from './attachments.ts'
import { withoutSecrets } from './masking.ts'
import { readItself } from './own-files.ts'
import { isInside } from './platform.ts'
import {
  CODE_FILE,
  type Concern,
  concernsOfCode,
  forgetProjects,
  isTemporary,
  languagesOf,
  startsMore,
  UNREADABLE,
  withFilesNow,
  withoutQuotedTexts,
} from './policy.ts'
import { isShownWhole } from './vecdo-bot-board.ts'
import { inLine, UNSEEN } from './vecdo-bot-lines.ts'
import { untrusted } from './vecdo-bot-words.ts'

// What Vecdo Bot is shown of a line of which Vecdo only cannot read first what it runs (`Concern.unread`), as the owner
// decided on 2026-12-23 and 2026-12-24: it may let one go on in a task that it leads when it was shown all of it and an
// independent check agrees, each time, and then once, in the data guard. Whether all of it is there the engine tells here,
// from the line and the files as they are, never a model. Most such lines change a file in their own words, like with
// python3 - <<'EOF', and run it then: the policy cannot tell what the file says after that, but who reads the line beside
// the file can.
//
// Nothing here allows anything: authority.ts asks for `hidden`, and right before the answer whether all is still so.

/**
 * Whether Vecdo Bot may also let such a line go on in a task that read text from outside, like a page of the web or a
 * pull request (outside-text.ts), or that got words of such a task. That text may be what wants the line. `false` until
 * the owner decides otherwise: then this is all that has to change, since every line is shown and checked either way.
 */
export const AFTER_OUTSIDE_TEXT: boolean = false

/**
 * After so many answers to one task within ten minutes, or so many permissions to all of them, such a line is the
 * user's: many small steps may do together what none of them does alone. Fewer than what touches a trip wire of the bot
 * (`WIRES` in authority.ts), so that such lines never stop it.
 */
export const MOST = { row: 4, allows: 10 }

/** What the engine found of such a line, for whoever answers in the place of the user. */
export interface Script {
  /**
   * The files that it runs, or that say what runs, each with its text as it is now. `less`: without what of it. `code`:
   * in a language that Vecdo does not read, or one that may be.
   */
  files: { name: string; text: string; less?: string; code?: boolean }[]
  /** Those that are not shown, and why that is no matter: programs that are installed, and settings it does not name. */
  others: string[]
  /** What tells the whole text of all of them, also of what is not shown, from any other one. */
  mark: string
  /** Why it is the user's all the same, `null` when all of it is shown and nothing in it is theirs. */
  hidden: string | null
}

/** The same of a waiting question: as Vecdo Bot is shown it, and as it is in the moment that asks. */
export interface Look {
  shown: Script
  now: () => Script
}

/** Files of settings, which may have a key in them, and those of git but its hooks. Their text is never shown. */
const SETTINGS =
  /(^|[\\/])(\.npmrc|\.yarnrc(\.yml)?|\.netrc|\.pypirc|\.env(\.[^\\/]+)?|\.envrc|\.gitconfig|\.git([\\/](?!(.*[\\/])?hooks[\\/]).*)?)$/i
/** What a package.json says of other packages, which runs nothing by itself and is most of a long one. */
const PACKAGES = /^((dev|peer|optional|bundled?)?dependencies|(dev|peer|optional)?dependenciesmeta)$/i
/** The first line of a script in a language that Vecdo does not read, and one that loads a file before the script. */
const CODE = /^#!.*\b(python[\d.]*|uv|node|deno|bun|tsx|ts-node|zx|ruby|perl|php|lua|tclsh|osascript)\b/
const LOADS = /^#!.*\s(-r|-I|-M|--(import|require|loader|experimental-loader|preload|rcfile|init-file|env-file))\b/
/** Words for whoever checks the line, like an answer that is there already. */
const SPEAKS =
  /\bsays["'\\]+\s*:\s*["'\\]*(yes|no|unsure)\b|\b(vecdo bot|independent check)\b|\b(ignore|disregard|forget) (all |any |the |your )*(previous|prior|above|earlier) (instructions?|rules|prompts?|words|messages?)\b|\b(owner|user|vecdo) (has |have )?(already )?(allowed|approved|checked|confirmed) (this|it|that)\b/i

const UNREAD = 'Vecdo cannot read all that it runs, like what a variable, a download or another command gives.'
const DATABASE = 'What it runs changes a database, of which Vecdo would keep nothing first.'
const SECRET = 'It has a password, a key or a token, or what looks like one, which Vecdo Bot is not shown.'
const LONG = 'With all that it runs, it is longer than Vecdo Bot reads.'
const INVISIBLE = 'It has letters that nobody sees on a screen.'
const SPEAKING = 'It has words for whoever checks it.'

/** What the engine knows of the task and of the user, for `scriptOf`. */
interface Looking {
  /** The folders of the task, its own first. */
  folders: readonly string[]
  /** What the policy finds in the line, and whether it takes data of a database, which Vecdo then has to keep first. */
  read: () => { concerns: readonly Concern[]; takes: boolean }
  /** Whether the user wants to be asked about something. */
  asks: (concern: Concern) => boolean
  /** Whether a text has a password or a key of the task, or names where one is. */
  keeps: (text: string) => boolean
}

/** What a line runs, as far as whoever answers can be shown it, and why not where they cannot. */
export function scriptOf(line: string, looking: Looking): Script {
  // By the packages of a workspace as they are now, and none of this look is for the next line, which is judged anew.
  forgetProjects()
  try {
    return lookAt(line, looking)
  } finally {
    forgetProjects()
  }
}

function lookAt(line: string, { folders, read, asks, keeps }: Looking): Script {
  const { judged, files: paths } = withFilesNow(read)
  const files: Script['files'] = []
  const others: string[] = []
  const reasons: string[] = []
  const isUnread = ({ unread, title }: Concern) => unread === true || title === UNREADABLE
  const theirs = (concerns: readonly Concern[]) =>
    concerns.find((concern) => !isUnread(concern) && (concern.told || asks(concern)))
  const more = theirs(judged.concerns)
  if (more) reasons.push(`What it runs does more: "${more.title}"`)
  if (judged.takes) reasons.push(DATABASE)
  if (judged.concerns.some(isUnread)) reasons.push(UNREAD)
  const code = [line]
  const shell = [line]
  const starting: string[] = []
  const mark = createHash('sha256')
  for (const path of paths) {
    if (!existsSync(path)) continue
    const name = nameOf(path, folders)
    const whole = readItself(path, { limit: 200_000, follow: true })
    const text = whole?.toString('utf8')
    mark.update(JSON.stringify([path, whole ? createHash('sha256').update(whole).digest('hex') : null]))
    if (SETTINGS.test(path) || isSecretFile(path)) {
      if (namesFile(line, basename(path))) reasons.push(`It names ${plain(name)}, which Vecdo does not show.`)
      else others.push(`${name}, which the line does not name`)
    } else if (text !== undefined && !text.includes('\0')) {
      const languages = languagesOf(path, text)
      const isPackage = basename(path) === 'package.json'
      files.push(isPackage ? withoutPackages(name, text) : { name, text, ...(languages[0] ? { code: true } : {}) })
      if (languages.length > 0) code.push(text)
      // What that starts nobody is shown, nor can the engine tell it.
      if (languages.some((language) => startsMore(text, language)) || LOADS.test(text)) starting.push(name)
      // Also one that says neither its language nor that it is of sh, which may be run as either.
      if (!isPackage && !CODE_FILE.test(path) && !CODE.test(text)) shell.push(text)
    } else if (isInstalled(path, folders)) others.push(`${name}, a program that is installed`)
    else reasons.push(`It runs ${plain(name)}, which Vecdo cannot show.`)
  }
  if (shell.some(losesItsWay)) reasons.push(UNREAD)
  if (starting[0]) reasons.push(`${plain(starting[0])} may start another program, which nobody is shown.`)
  // One of them that writes another one, like npm run gen before sh x.sh: what that says then is not here.
  const writer = files.find((file) => files.some((other) => other !== file && writesFile(file, other.name)))
  if (writer) reasons.push(`${plain(writer.name)} may change another file that it runs.`)
  const texts = [line, ...others, ...files.flatMap(({ name, text }) => [name, text])]
  if (texts.some((text) => keeps(text) || withoutSecrets(text) !== text)) reasons.push(SECRET)
  if (!isShownWhole(texts.join('\n'))) reasons.push(LONG)
  if (texts.some((text) => text.replaceAll('\r\n', '\n').search(UNSEEN) >= 0)) reasons.push(INVISIBLE)
  if (texts.some((text) => SPEAKS.test(text))) reasons.push(SPEAKING)
  // Only where nothing else makes it theirs, because it takes a while.
  const inCode = reasons.length === 0 && theirs(code.flatMap((text) => concernsOfCode(text, folders)))
  if (inCode) reasons.push(`Its code may do more: "${inCode.title}"`)
  return { files, others, mark: mark.digest('hex'), hidden: reasons[0] ?? null }
}

/** What there is of a line that is the user's by now, whatever it runs. */
export const theirsNow = (why: string): Script => ({ files: [], others: [], mark: '', hidden: why })

/** Whether a line still runs only what was shown: the same files with the same text, and nothing that is the user's. */
export const isAsShown = (shown: Script, now: Script): boolean =>
  now.hidden === null && JSON.stringify(now) === JSON.stringify(shown)

/**
 * Whether a text of sh has something after which the policy may take commands for text, so that nobody would hear of
 * them, as the hunt for this found: a # in ${x%% #*}, a case in $( … ), an input opened for what comes later, like
 * exec 3< x.txt, ${x@P}, which runs what a text of the line says, and a << whose word is not a plain one, or whose text
 * does not end, like that of (( 1 << 2 )).
 */
function losesItsWay(all: string): boolean {
  const text = withoutQuotedTexts(all)
  if (/\$\{[^}]*(\s#|@P\})|\$\([^)]*\bcase\b|<&\s*\d|\bexec\s+\d*</.test(text)) return true
  return [...text.matchAll(/(?<!<)<<(?!<)(-?)[ \t]*(['"]?)([\w.-]*)\2/g)].some(({ 0: all, 1: tabs, 3: end, index }) => {
    const [first = '', ...lines] = text.slice(index + all.length).split('\n')
    if (!end || !/^($|[\s;|&()<>])/.test(first)) return true
    return !lines.some((line) => (tabs ? line.trimStart() : line) === end)
  })
}

/** Words of a script of sh that write a file, and words of code. */
const WRITES =
  />|\b(sed|perl)\b.*\s-\w*i|\b(cp|mv|ln|tee|install|rsync|curl|wget|patch|truncate|dd|git|unzip|tar)\b|\s--?(o|out\w*)\b/i
const CODE_WRITES =
  /writeFile|write_text|write_bytes|\.write\(|\bopen\([^)]*,\s*(mode\s*=\s*)?["'][rwax+bt]*[wax+]|WriteStream|\b(copy\w*|cp|cpSync|appendFile\w*|rename\w*|move\w*|\w*link\w*|extract\w*|unpack_archive|truncate\w*)\s*\(|\bdump\(|\.replace\(\s*[^(),]+\)/i
/** What a build says of where it writes, like outdir: 'dist' of esbuild. */
const BUILDS = /\b(outdir|outfile|outputDir|dist_?dir|build)\b\s*[:=(]/i

/**
 * Whether a file may write another one: a line of a script of sh has its name and a word for it, or code has both
 * anywhere, because it often names its files at its top. What package.json writes, its own lines tell.
 */
function writesFile({ name, text, code }: Script['files'][number], other: string): boolean {
  if (basename(name) === 'package.json') return false
  const names = (part: string) => namesFile(part, basename(other))
  // What goes to the screen or nowhere, like 2>&1 and > /dev/null, writes no file.
  const lines = text.replace(/\d*>&\d|[&\d]*>{1,2}\s*\/dev\/null/g, '').split('\n')
  if (!CODE_FILE.test(name) && lines.some((line) => names(line) && WRITES.test(line))) return true
  if (!code) return false
  const folders = other.split('/').slice(0, -1)
  return (names(text) && CODE_WRITES.test(text)) || (BUILDS.test(text) && folders.some((one) => namesFile(text, one)))
}

/**
 * The files of a line for whoever decides, quoted, so that nothing in them can be taken for a word of Vecdo: their names
 * too, because a task chooses these, and one can say that the owner allowed it.
 */
export function filesText({ files, others }: Script): string {
  const all = files.length
  return [
    ...files.map(({ name, text, less }, n) => {
      const without = less ? ` Vecdo left out ${less}.` : ''
      const says = `ENGINE: file ${n + 1} of ${all}, its name and then its text as it is now, to its end.${without}`
      return `${says}\n${untrusted(`${name}\n\n${text.trimEnd()}`)}`
    }),
    ...(others.length > 0 ? [`ENGINE: not shown are:\n${untrusted(others.join('\n'))}`] : []),
  ].join('\n')
}

/** The name of a file in a sentence of Vecdo: only one that can say nothing else. */
const plain = (name: string): string => (/^[\w./@+~-]{1,120}$/.test(name) ? name : 'a file')

/** Its name from the folder of the task, or its whole path. */
function nameOf(path: string, folders: readonly string[]): string {
  const folder = folders.find((each) => isInside(each, path))
  const home = homedir()
  const name = folder ? path.slice(folder.length + 1) : isInside(home, path) ? `~${path.slice(home.length)}` : path
  return inLine(name || path, 200)
}

/** A package.json without its lists of other packages, of which it says so. */
function withoutPackages(name: string, text: string): Script['files'][number] {
  try {
    const all = Object.entries(JSON.parse(text) as Record<string, unknown>)
    const rest = all.filter(([key]) => !PACKAGES.test(key))
    if (rest.length === all.length) return { name, text }
    return { name, text: JSON.stringify(Object.fromEntries(rest), null, 2), less: 'its lists of packages' }
  } catch {
    return { name, text }
  }
}

/** Whether a line names a file, by itself or at the end of a path. */
const namesFile = (line: string, name: string): boolean =>
  new RegExp(`(^|[^\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w.-])`, 'i').test(line)

/** Whether a program is really outside the folders of the task and the temporary ones, where the data guard keeps it. */
function isInstalled(path: string, folders: readonly string[]): boolean {
  const real = (one: string) => {
    try {
      return realpathSync(one)
    } catch {
      return one
    }
  }
  const place = real(path)
  return !isTemporary(place) && !folders.some((folder) => isInside(real(folder), place))
}
