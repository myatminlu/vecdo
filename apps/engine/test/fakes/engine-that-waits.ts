// A program that stays, like the engine: with `again` it first starts itself again as the engine does, then it says
// its number and its flags, and keeps a value in its memory that only a debugger could read.
import { startWithoutDebugger } from '../../src/no-debugger.ts'

if (process.argv.includes('again')) startWithoutDebugger()
;(globalThis as { kept?: string }).kept = 'only in its memory'
console.log(JSON.stringify({ pid: process.pid, flags: process.execArgv }))
setInterval(() => {}, 1_000)
