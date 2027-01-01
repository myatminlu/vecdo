import { ASSIGNMENT, type Call, callsIn, ownWords, programOf } from './shell.ts'
import { isHarmlessName, showsWith, split, UNKNOWN } from './shows-only.ts'

// What a line only looks for, or says on the screen, is no command of it: "release|publish|npm " of grep, or what echo
// says. Beside something that Vecdo cannot read, each text of a line counts as a command that it may run (`stillAsked`
// of policy.ts), and a name in it as a variable that it may set. Not a text that reaches nothing: it goes only to a
// program that looks for it or shows it, and what that prints goes to the screen, or on to one that only shows it too.

/** Programs whose words are texts that they look for or show. */
const LOOKS_FOR = split('grep egrep fgrep zgrep rg git sed awk gawk mawk perl jq tr cut echo printf')
/** Of these a text says where the output goes from then on, or that a name stands for another program. */
const TURNS = split('exec alias unalias enable hash autoload zmodload coproc script fc history')
/** The word before, or the line itself, as another command gets them. */
const LINE_ITSELF = /\$(?:_(?!\w)|\{[!#=^~]*_(?!\w))|\b(?:BASH_COMMAND|(?:BASH|ZSH)_EXECUTION_STRING)\b/
const NOWHERE = /^\/dev\/(?:null|stderr|tty)$/
const ENDS_GROUP = /^(?:done|fi|esac)$/

/** A word into which the shell puts only the value of a variable, or what a command prints: it sets nothing itself. */
const isText = (word: string, call: Call): boolean =>
  !/[$`]/.test(word) ||
  call.literal?.get(word) === true ||
  !/[$`]/.test(word.replace(/\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\}|\(\))/g, ''))

/** What a call runs. `given`: the words after its name, and `args` the same with a mark for what the shell puts in. */
interface Program {
  name: string
  given: string[]
  args: string[]
}
/** `null` where Vecdo does not know it, like after a variable that may change what it does. */
function programIn(call: Call): Program | null {
  const words = ownWords(call)
  const at = words.findIndex((word) => !isHarmlessName(ASSIGNMENT.exec(word)?.[1] ?? ''))
  const [first = '', ...given] = at < 0 ? [] : words.slice(at)
  if (first === '' || /[$`=]/.test(first)) return null
  const args = given.map((word) =>
    call.literal?.get(word) === true ? word : word.replace(/\$(?:\w+|\{[^}]*\}|\(\))|[$`]/g, UNKNOWN),
  )
  return { name: programOf(first), given, args }
}

/** Whether a call only shows or looks for something by its words, so that it writes no file itself. */
export function onlyShows(call: Call): boolean {
  const own = programIn(call)
  return own !== null && showsWith(own.name, own.args)
}

/** Options of grep and rg that let it print a number or the names of files, and none of the text that it finds. */
const COUNTS = /^-[^\W\dABCDEMTdefgjmrt]*[cqlL]|^--(?:count|quiet|silent|files-with(?:out)?-match(?:es)?)$/

/**
 * The calls of a line of sh whose words are only looked for or shown. None where the line may take what they print
 * somewhere else than it says there, like after exec > x.sh.
 */
export function onlyShown(calls: readonly Call[], line: string): ReadonlySet<Call> {
  const none = new Set<Call>()
  /** What gets the output of a call for sure, and what may get that of any. */
  const takers = new Map<Call, Call[]>()
  const unsure: Call[] = []
  const written = new Set<Call>()
  const programs = new Map(calls.map((call) => [call, programIn(call)]))
  const shows = (call: Call): boolean => {
    const own = programs.get(call)
    return own !== null && own !== undefined && showsWith(own.name, own.args) && !isRenamed(own.name, line)
  }
  for (const call of calls) {
    const [first = ''] = call.words
    const goesToFile = (call.outputs ?? []).some((file) => !NOWHERE.test(file))
    if (TURNS.has(programs.get(call)?.name ?? programOf(first))) return none
    if (ENDS_GROUP.test(first) && goesToFile) return none
    // a=( … ) is a list of words, and =( … ) of zsh a file with what stands in it prints: no commands of the line.
    if (line.includes('=(') && call.words.at(-1)?.endsWith('=')) return none
    const asksForLine = [...call.words, call.stdin].some(
      (word) => LINE_ITSELF.test(word) && !(call.literal?.get(word) === true && shows(call)),
    )
    if (asksForLine) return none
    if (goesToFile) for (const inner of [call, ...(call.group ?? [])]) written.add(inner)
    if (!call.piped) continue
    const from = [...(call.producer ? [call.producer] : []), ...(call.fromGroup ?? [])]
    for (const each of from) takers.set(each, [...(takers.get(each) ?? []), call])
    if (from.length === 0 || ENDS_GROUP.test(call.producer?.words[0] ?? '')) unsure.push(call)
  }
  const known = new Map<Call, boolean>()
  const isShown = (call: Call): boolean => {
    const before = known.get(call)
    if (before !== undefined) return before
    known.set(call, false)
    const { name = '', args = [] } = programs.get(call) ?? {}
    const counts = name === 'wc' || (/^(?:[ef]?grep|rg)$/.test(name) && args.some((arg) => COUNTS.test(arg)))
    const gets = takers.get(call) ?? []
    const goesOn = () => (gets.length > 0 ? gets.every(isShown) : !call.inside && !isLater(call))
    const shown = shows(call) && (counts || (!written.has(call) && goesOn()))
    known.set(call, shown)
    return shown
  }
  if (!unsure.every(isShown)) return none
  return new Set(calls.filter((call) => LOOKS_FOR.has(programs.get(call)?.name ?? '') && isShown(call)))
}

/** Whether a line gives the name of a program to a function of its own, also in a text. */
const isRenamed = (program: string, line: string): boolean =>
  /[()]|\bfunction\b/.test(line) &&
  new RegExp(
    `(?:^|[\\s;&|({'"\`])(?:function\\s+${escaped(program)}(?![\\w.:-])|${escaped(program)}\\s*\\(\\s*\\))`,
  ).test(line)
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether a call stands in a function, whose output goes where something calls it. */
function isLater({ part }: Call): boolean {
  for (let at = part ?? null; at; at = at.within) if (at.runs === 'later') return true
  return false
}

/** The words of these calls that reach nothing which could run them. */
export const textsShown = (shown: ReadonlySet<Call>): string[] =>
  [...shown].flatMap((call) => (programIn(call)?.given ?? []).filter((word) => isText(word, call)))

/**
 * Where a line reads a variable, like $NAME, ${NAME:-x}, ${#NAME} or ${=NAME} and ${(z)NAME} of zsh: not where it sets it
 * too, like ${NAME:=x} and ${NAME::=x}.
 */
export const readsOf = (name: string): RegExp =>
  new RegExp(`\\$(?:[=~^]{0,3}${name}|\\{(?:\\([^(){}]*\\))?[#=~^]*${name}(?!:{0,2}=))(?!\\w)`, 'g')

/**
 * Whether a line of sh names a variable only in such texts, like DOCKER_HOST of env | grep DOCKER_HOST, and in $NAME:
 * then it does not set it. Each place where the name stands has to be one of these, or of those that `besides` counts in
 * a call, like the one of unset DOCKER_HOST.
 */
export function onlyLookedFor(name: string, line: string, besides: (call: Call) => number = () => 0): boolean {
  const names = new RegExp(`(?<![\\w$])${name}(?!\\w)`, 'g')
  const count = (text: string) => text.replace(readsOf(name), '').match(names)?.length ?? 0
  let calls: Call[]
  try {
    calls = callsIn(line)
  } catch {
    return false
  }
  const shown = onlyShown(calls, line)
  let found = 0
  for (const call of calls) {
    const texts = shown.has(call) ? textsShown(new Set([call])) : []
    const all = [...call.words, call.stdin].reduce((sum, text) => sum + count(text), 0)
    const looked = texts.reduce((sum, text) => sum + count(text), 0) + besides(call)
    if (all > looked) return false
    found += looked
  }
  return found >= count(line)
}
