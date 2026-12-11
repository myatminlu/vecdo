// An MCP server for the tests of watchers of services, as a program: `node services-mcp.mjs <file>`. Its tools answer like
// those of the official servers of Sentry, Linear, Gmail and Google Calendar, with what <file> holds as JSON, read at each
// call, so that a test can change it. Each call, with its arguments, is added to <file>.calls. `update_issue` stands for
// a tool that changes something, which a watcher must never call.
import { appendFileSync, readFileSync } from 'node:fs'
import { Server } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'

const [file = ''] = process.argv.slice(2)
const READS = { readOnlyHint: true, destructiveHint: false }
const tool = (name, annotations = READS) => ({ name, inputSchema: { type: 'object', properties: {} }, annotations })
const TOOLS = [tool('search_issues'), tool('list_issues'), tool('search_threads'), tool('list_events')]

serveStdio(() => {
  const server = new Server({ name: 'services', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler('tools/list', async () => ({
    tools: [...TOOLS, tool('update_issue', { readOnlyHint: false, destructiveHint: false })],
  }))
  server.setRequestHandler('tools/call', async ({ params }) => {
    const answers = JSON.parse(readFileSync(file, 'utf8'))
    // After the answers are read: a test that waits for this call may change them at once for the next one.
    appendFileSync(`${file}.calls`, `${JSON.stringify({ tool: params.name, args: params.arguments ?? {} })}\n`)
    const answer = answers[params.name] ?? {}
    // Like Sentry: the answer as structured content and as JSON text. The others give the JSON text only.
    return params.name === 'search_issues'
      ? { structuredContent: answer, content: [{ type: 'text', text: JSON.stringify(answer) }] }
      : { content: [{ type: 'text', text: JSON.stringify(answer) }] }
  })
  return server
})
