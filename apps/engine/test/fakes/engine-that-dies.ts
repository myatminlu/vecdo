// Starts an agent that starts something itself. The test kills this process without a warning.
import { AgentProcess } from '../../src/agent-process.ts'

const [, , folder = '.'] = process.argv
/** On Windows a Node.js that starts another one, which runs on, like `sleep 1000 &` of the shell elsewhere. */
const windows = [
  process.execPath,
  '-e',
  "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); require('node:fs').writeFileSync('pids', process.pid + ' ' + c.pid); setInterval(() => {}, 1000)",
]
const script = 'trap "" TERM; sleep 1000 & echo "$$ $!" > pids; wait'
new AgentProcess(process.platform === 'win32' ? windows : ['/bin/sh', '-c', script], { cwd: folder, env: process.env })
setInterval(() => {}, 1_000)
