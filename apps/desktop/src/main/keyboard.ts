import { readInfo } from '@vecdo/engine/launch'
import { execFile } from '@vecdo/engine/processes'
import { app, type BrowserWindow, screen } from 'electron'
import { appsIn, parentsIn, type Typing, takesBack, terminalsIn, typesNow, typingAfter } from '../shared/keyboard.ts'

// Keeping the keyboard while the user types (shared/keyboard.ts), on macOS: when an app that an agent of Vecdo started
// comes in front, Vecdo comes in front again, but never before what the user started in a terminal of Vecdo. Only reads what macOS says of the apps, and never looks at what is typed.

/** How long macOS may take to say who is in front, before Vecdo asks once more. */
const ASK_AGAIN_MS = 120

/** Whether the user wants it, which the window says each time it starts (Settings › General). On until then. */
let on = true
let typing: Typing = null
/** When Vecdo last came in front again, by the app it came in front of. */
const taken = new Map<number, number>()

/** What a command prints, or nothing when it could not run: then Vecdo stays where it is. */
const said = (program: string, args: string[]) =>
  new Promise<string>((resolve) => {
    execFile(program, args, { encoding: 'utf8', timeout: 2_000, maxBuffer: 8 << 20 }, (error, out) =>
      resolve(error ? '' : String(out)),
    )
  })

/** What the user chose. */
export function keepKeyboard(choice: boolean): void {
  on = choice
}

/** Hears the keys of a window, only for when the last one was pressed and where the pointer was. */
export function watchTyping(window: BrowserWindow): void {
  if (process.platform !== 'darwin') return
  window.webContents.on('before-input-event', (_, input) => {
    typing = typingAfter(typing, input, Date.now(), () => screen.getCursorScreenPoint())
  })
}

/** Comes in front again when an app of an agent took the keyboard while the user typed. */
async function comeBack(asks: number): Promise<void> {
  if (!on || !typesNow(typing, Date.now(), screen.getCursorScreenPoint())) return
  const [list, ps] = await Promise.all([
    said('/usr/bin/lsappinfo', ['list']),
    said('/bin/ps', ['-axo', 'pid=,ppid=,tty=']),
  ])
  const { front, coalition } = appsIn(list, process.pid)
  // macOS has not said yet which app came in front.
  if (front === process.pid && asks > 1) {
    setTimeout(() => void comeBack(asks - 1), ASK_AGAIN_MS)
    return
  }
  const engine = readInfo()?.pid
  const roots = [process.pid, ...(engine ? [engine] : [])]
  const started = { roots, parents: parentsIn(ps), terminals: terminalsIn(ps), coalition }
  const now = Date.now()
  if (!takesBack({ on, typing, now, pointer: screen.getCursorScreenPoint(), front, started, taken })) return
  if (front !== null) taken.set(front, now)
  app.focus({ steal: true })
}

/** Starts watching for another app in front. Nothing off macOS, where apps do not take the keyboard this way. */
export function startKeepingKeyboard(): void {
  if (process.platform !== 'darwin') return
  app.on('did-resign-active', () => void comeBack(3))
}
