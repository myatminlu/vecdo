import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { isWindows } from './platform.ts'

// From which folder a name in words counts: who writes "cd other && scp backup.dump db:/" means the file in other, and after
// a popd the one where they were before. But words are no script. Prose stands around the commands, and nobody says for
// which shell they are: what a ( ), a & or a " does to a cd is one thing in sh and another in PowerShell and in cmd. So only
// what is the same in all of them is followed, and from the first sign on that may change it nobody can tell: there only a
// whole path names a file. A yes for one file never becomes one for another that is called the same.

/** A piece of words, with the folder from which a name in it counts. `null`: nobody can tell. */
interface Piece {
  words: string
  from: string | null
}

const GOES = 'cd|chdir|pushd|sl|(?:set|push)-location'
const BACK = 'popd|pop-location'
/** What says in words where the next ones are. */
const SIGNS = new RegExp(
  [
    // A cd with its folder. In cmd cd.. and cd\ need no space, and /d is about the drive.
    String.raw`(?<![\w/-])(?<goes>${GOES})(?=\.\.|[\\/\s;&|)}]|$)(?:[ \t]+(?:/d|-(?:literal)?path)(?=[ \t]))?(?<gap>[ \t]*)(?<to>"[^"\n]*"|'[^'\n]*'|[^\s;&|()"'“”]+)?`,
    // The way back, and a drive alone, to which cmd goes.
    String.raw`(?<![\w/-])(?<back>${BACK})(?![\w-])`,
    String.raw`(?<drive>[a-z]:)(?<=(?:^|[;&|\n])[ \t]*[a-z]:)(?=[ \t]*(?:$|[;&|\n]))`,
    // A word in quotes, but none in which something goes to a folder.
    String.raw`(?<=[\s=])(?<quote>["'])(?=\S)(?:(?!(?<![\w/-])(?:${GOES}|${BACK})(?![\w-]))[^"'\n])*(?<=\S)\k<quote>(?=[\s;&|]|$)`,
    // The end of a command, also before one that PowerShell starts with &.
    String.raw`(?<end>&&|[;\n](?:[ \t]*&(?=[ \t]))?)`,
    // And what may take a cd back or keep it for itself, like a shell of its own that is over.
    String.raw`<<|[(){}|"“”]|(?<!\w)'|'(?!\w)|(?<![<>])&(?!>)|(?<![\w-])(?:fi|done|esac)(?![\w-])`,
  ].join('|'),
  'gi',
)
/** After so many of them, or in a path as long as no system has one, nobody oversees that. */
const MOST_MOVES = 20
const LONGEST_PATH = 4_096

/**
 * What stands right before a cd that somebody means: nothing else of its command, the sign of a list or a prompt, or a word
 * with which people ask for it. Behind any other, like echo, sudo or ||, it goes nowhere, or only sometimes.
 */
const MEANT_BEHIND =
  /[;&({>]$|[^\s -~]$|\w[,.:]$|(?:^|\s)(?:[-*$%]|please|run|execute|do|use|then|and|first|now|just|also|with|by|via|to|is)$/i
const GLUED_BEHIND = /[;&({"']$|[^\s -~]$/
function isMeant(text: string, at: number): boolean {
  const before = text.slice(0, at).trimEnd()
  const gap = text.slice(before.length, at)
  return before === '' || gap.includes('\n') || (gap === '' ? GLUED_BEHIND : MEANT_BEHIND).test(before.slice(-12))
}

/** What a shell puts in there, or a folder that only it knows, like the last one or the one of a drive. */
const UNTOLD = /^[-+]|^~[^/]|^[a-z]:(?![\\/])|["'$*?[\]{}\\%!^<>]/i
/** Where a cd goes from a folder. */
function folderOf(to: string, from: string | null): string | null {
  const written = to.replace(/^(["'])(.*)\1$/s, '$2')
  const target = written.replace(/^~(?=\/|$)/, () => homedir())
  const isWhole = isWindows ? /^[a-z]:[\\/]/i.test(target) : isAbsolute(target)
  // In quotes sh takes a ~ as the name of a folder, and PowerShell does not.
  if (UNTOLD.test(written) || /^["']~/.test(to) || (from === null && !isWhole)) return null
  return target.length + (from?.length ?? 0) < LONGEST_PATH ? resolve(from ?? '', target) : null
}

/** Whether more than a place for what it prints stands between a cd with its folder and the end of its command. */
const hasWords = (text: string): boolean => /\S/.test(text.replace(/\d?>{1,2}[ \t]*(?:&\d|[^\s;&|]+)/g, ''))
const ENDS = /[ \t]*(?:$|[;&|\n])/y
function endsAt(text: string, at: number): boolean {
  ENDS.lastIndex = at
  return ENDS.test(text)
}

/** `isOver`: whatever moved in it, the last thing is another command, and nothing in it left open where that is. */
function piecesIn(text: string, start: string | null): { pieces: Piece[]; moves: number; isOver: boolean } {
  const pieces: Piece[] = []
  /** The folders to which popd goes back. */
  const left: (string | null)[] = []
  let [from, begin, moves] = [start, 0, 0]
  /** Where the words of the last cd end, for as long as its command goes on. */
  let after: number | null = null
  const goOn = (next: string | null, at: number, end = at) => {
    pieces.push({ words: text.slice(begin, at), from })
    ;[from, begin] = [next, end]
  }
  // The lines of a text for another program are no commands.
  const ofText = text.indexOf('<<')
  let isClear = true
  for (const { 0: found, index: at, groups = {} } of text.matchAll(SIGNS)) {
    const { goes, gap, to, back, drive, quote, end } = groups
    const isMove = (goes ?? back ?? drive) !== undefined
    if (quote !== undefined || (!isMove && moves === 0)) continue
    if (end !== undefined) {
      // In cmd a folder has spaces without quotes too, and sh takes only the first word.
      if (after !== null && hasWords(text.slice(after, at))) {
        left.length = 0
        goOn(null, at)
      }
      after = null
      continue
    }
    const isSure = isMove && (ofText < 0 || at < ofText) && isMeant(text, at)
    // "Our CD made it" and "the cd/ci job" go nowhere, but cmd does with CD other and with cd\other.
    const isOdd =
      goes !== undefined && (/^[A-Z](?:[A-Z]|[a-z]+$)/.test(goes) || (gap === '' && /^[\\/]/.test(to ?? '')))
    if (isOdd && !(isSure && to !== undefined && endsAt(text, at + found.length))) continue
    if (!isMove || ++moves > MOST_MOVES) {
      goOn(null, at)
      isClear = false
      break
    }
    const now = after === null ? from : null
    let next: string | null = null
    if (back !== undefined) next = left.pop() ?? null
    else if (goes !== undefined && to !== undefined && !isOdd) next = folderOf(to, now)
    const isPush = /^push/i.test(goes ?? '')
    if (isPush) left.push(now)
    // Alone, or with a number, pushd only turns around what it has.
    if (!isSure || (isPush && !/^[^-+]/.test(to ?? ''))) left.length = 0
    goOn(isSure ? next : null, at, at + found.length)
    after = begin
  }
  pieces.push({ words: text.slice(begin), from })
  const isOver = isClear && after === null && /[^\s;&]/.test(text.slice(begin))
  return { pieces, moves, isOver }
}

/** The pieces of words, each with the folder from which a name in it counts, where they are said in a folder. */
export function piecesOf(text: string, folder: string): Piece[] {
  const spans = text.split(/`+/)
  let [inProse, inCode]: [string | null, string | null] = [folder, folder]
  return spans.flatMap((span, n) => {
    const isCode = n % 2 === 1
    const { pieces, moves, isOver } = piecesIn(span, isCode ? inCode : inProse)
    if (moves === 0) return pieces
    // Between two ` a cd is only an example for the prose around it, when more comes after it there. The next example may go
    // on from there, and in PowerShell a ` is something else.
    const isExample =
      isCode && n + 1 < spans.length && !/^[ \t]|[ \t]$/.test(span) && !/^[\w$]/.test(spans[n + 1] ?? '')
    if (!isExample || !isOver) inProse = null
    inCode = null
    return pieces
  })
}
