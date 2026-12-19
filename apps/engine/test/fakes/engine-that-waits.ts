// A program that stays, like the engine: with `again` it first starts itself again as the engine does, with `deaf` it
// takes the signal itself as the app and `vecdo` do, then it says its number and its flags, and keeps a value in its memory that only a debugger could read.
import { startWithoutDebugger } from '../../src/no-debugger.ts'

if (process.argv.includes('again')) startWithoutDebugger()
// Like the app and `vecdo`, which Node.js starts without the flag.
if (process.argv.includes('deaf')) await import('../../src/no-debugger-signal.ts')
;(globalThis as { kept?: string }).kept = 'only in its memory'
console.log(JSON.stringify({ pid: process.pid, flags: process.execArgv }))
setInterval(() => {}, 1_000)
