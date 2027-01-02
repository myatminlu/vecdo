import { form, isNumber, isWritten, setBy, split, takenApart } from './line-forms.ts'
import { callsOf, functionsIn } from './line-runs.ts'
import { startedBy } from './line-starts.ts'
import { type Value, waysOf } from './line-values.ts'
import { type Call, ownWords } from './shell.ts'

// What adb runs on an emulator, for full-permission-lines.ts: a virtual phone of this computer, which the tools for
// Android make and throw away, with the data of the app that somebody builds. A file or a database that a line there
// changes is one of that phone, and neither of this computer nor one that people use.
//
// Only where the line says plainly that it is one, by its serial number: a phone that somebody holds in the hand has
// another one, and without any nobody can tell which phone it is. Nor where it may be one of another computer.

/** The options of adb itself that say which phone, by its serial number, and at which port of this computer adb listens. */
const OF_ADB = form({ letters: 'a', takes: 'sP' })
/** Its commands that run a line there, and the options of these. */
const RUNS_THERE = split('shell exec-out exec-in')
const OF_SHELL = form({ letters: 'nTtx', takes: 'e' })
/** Variables that send adb to another computer. */
const LEADS = split('ADB_SERVER_SOCKET ANDROID_ADB_SERVER_ADDRESS')
/** Programs of a phone that reach nothing but that phone. */
const OF_PHONE = split(`sqlite3 rm rmdir mv cp ln mkdir touch dd truncate cat ls echo printf find grep head tail wc sort
  cut tr sed stat chmod chown am pm cmd settings content input monkey svc wm dumpsys getprop setprop logcat screencap
  uiautomator ps pidof kill killall pkill sleep date id cd sync true test [`)
/** As whom a command may run there. */
const AS = split('0 root shell')

/** What a variable may be, by all that the commands beside it give it. `null` where that is not plain. */
function givenBy(calls: readonly Call[], { name, isName, isCut, instead }: Value): string[] | null {
  if (isName || isCut || instead !== '') return null
  const found: string[] = []
  for (const call of calls) {
    const [first, second, third, ...list] = ownWords(call)
    if (first === 'for' && second === name && third === 'in') found.push(...list)
    // Like read DEVICE, which nobody can tell.
    else if (ownWords(call).slice(1).includes(name)) return null
    for (const word of ownWords(call)) {
      const set = setBy(word)
      if (set?.name === name) found.push(set.value)
    }
  }
  return found.length > 0 ? found : null
}

/** The words of a function that only hands on what it gets, like those of s() { adb -s emulator-5554 "$@"; } for s. */
function meantBy(words: readonly string[], calls: readonly Call[]): readonly string[] {
  const own = [...functionsIn(calls).values()].filter(({ name }) => name === words[0])
  const body = own.length === 1 ? own[0]?.body : undefined
  const [call, ...more] = body ?? []
  const its = call ? ownWords(call) : []
  return more.length === 0 && its.at(-1) === '$@' ? [...its.slice(0, -1), ...words.slice(1)] : words
}

const isAdb = (path: string): boolean => path === 'adb' || path.endsWith('/platform-tools/adb')
const isSerial = (word: string): boolean => word.startsWith('emulator-') && isNumber(word.slice('emulator-'.length))

/** The line that some words run on an emulator, `null` for all else. `calls`: the commands beside them. */
export function onEmulator(words: readonly string[], calls: readonly Call[]): string | null {
  if (!words.some((word) => RUNS_THERE.has(word))) return null
  const [program = '', ...args] = startedBy(meantBy(words, calls)).words
  const all = (word: string, is: (each: string) => boolean) => waysOf(word, (value) => givenBy(calls, value)).every(is)
  if (!all(program, isAdb) || calls.some((call) => ownWords(call).some((word) => LEADS.has(setBy(word)?.name ?? ''))))
    return null
  const taken = takenApart(args, OF_ADB, true)
  const serials = taken?.options.filter(({ name }) => name === 's') ?? []
  const [command = '', ...rest] = taken?.others ?? []
  if (serials.length !== 1 || !all(serials[0]?.value ?? '', isSerial) || !RUNS_THERE.has(command)) return null
  const there = takenApart(rest, OF_SHELL, true)?.others ?? []
  return there.length > 0 ? there.join(' ') : null
}

/** Whether each command of a line on a phone is known to change nothing but what is on that phone. */
export function staysOnPhone(line: string): boolean {
  const calls = callsOf(line, 'sh')
  return (
    calls !== null &&
    calls.length > 0 &&
    calls.every((call) => {
      const words = startedBy(ownWords(call)).words
      const [first = '', as = ''] = words
      const isAs = (first === 'run-as' && isWritten(as) && !as.startsWith('-')) || (first === 'su' && AS.has(as))
      return OF_PHONE.has((isAs ? words[2] : first) ?? '')
    })
  )
}
