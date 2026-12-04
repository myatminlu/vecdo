// Starts an agent that starts something itself. The test kills this process without a warning.
import { AgentProcess } from '../../src/agent-process.ts'

const [, , folder = '.'] = process.argv
const script = 'trap "" TERM; sleep 1000 & echo "$$ $!" > pids; wait'
new AgentProcess(['/bin/sh', '-c', script], { cwd: folder, env: process.env })
setInterval(() => {}, 1_000)
