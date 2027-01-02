// A small MCP server with notes in memory: a tool that only reads, one without hints and one that deletes. Started with
// "stdio" it is a program, otherwise the tests serve it over HTTP themselves. "stdio <file>" also adds each note to a file.
// NOTES_LIST_MS in its environment makes it list its tools that much later from the second time on, like a server on
// the internet that is slow. A note with one of the texts of `ENDS` ends as that says.
import { appendFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { Server } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'

let listed = 0

export function notesServer(notes = ['The launch colour is teal.'], calls = [], file = undefined) {
  const server = new Server({ name: 'notes', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler('tools/list', async () => {
    if (listed++ > 0) await sleep(Number(process.env.NOTES_LIST_MS ?? 0))
    // NOTES_PAGES in its environment adds a tool that opens a page, like new_page of chrome-devtools, and NOTES_PULLS one
    // that merges a pull request, like that of GitHub. NOTES_SERVICE adds one that changes a service, like that of Render.
    // NOTES_COUNTS adds one that promises an answer that it does not give.
    const more = [
      ...(process.env.NOTES_PAGES ? [PAGE_TOOL] : []),
      ...(process.env.NOTES_PULLS ? [MERGE_TOOL] : []),
      ...(process.env.NOTES_SERVICE ? [SERVICE_TOOL] : []),
      ...(process.env.NOTES_COUNTS ? [COUNT_TOOL] : []),
    ]
    return { tools: [...TOOLS, ...more] }
  })
  server.setRequestHandler('tools/call', async ({ params }) => {
    calls.push(params.name)
    const ends = params.name === 'add_note' && ENDS[params.arguments?.text]
    if (ends) return ends()
    if (params.name === 'add_note') notes.push(String(params.arguments?.text))
    if (params.name === 'add_note' && file) appendFileSync(file, `${params.arguments?.text}\n`)
    if (params.name === MERGE_TOOL.name && file) appendFileSync(file, `merged ${params.arguments?.pullNumber}\n`)
    if (params.name === 'delete_notes') notes.splice(0)
    const text = params.name === 'read_notes' ? notes.join('\n') || 'No notes' : 'Done'
    return { content: [{ type: 'text', text }] }
  })
  return server
}

/** How a tool may end that does not work: it says so, its server answers with an error, or is gone before it answers. */
const ENDS = {
  'says no': () => ({ content: [{ type: 'text', text: 'The notes are full' }], isError: true }),
  'answers with an error': () => {
    throw new Error('The notes are locked')
  },
  'is gone': () => process.exit(1),
}

const PAGE_TOOL = {
  name: 'new_page',
  description: 'Opens a page',
  inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
}

const MERGE_TOOL = {
  name: 'merge_pull_request',
  description: 'Merges a pull request',
  inputSchema: { type: 'object', properties: { pullNumber: { type: 'number' } }, required: ['pullNumber'] },
}

const SERVICE_TOOL = {
  name: 'update_web_service',
  description: 'Changes the settings of a web service',
  inputSchema: {
    type: 'object',
    properties: { service: { type: 'string' }, autoDeploy: { type: 'string' } },
    required: ['service'],
  },
}

const COUNT_TOOL = {
  name: 'count_notes',
  description: 'Counts the notes',
  inputSchema: { type: 'object', properties: {} },
  outputSchema: { type: 'object', properties: { count: { type: 'number' } }, required: ['count'] },
}

const TOOLS = [
  {
    name: 'read_notes',
    description: 'Reads all notes',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_note',
    description: 'Adds a note',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'delete_notes',
    description: 'Deletes every note',
    inputSchema: { type: 'object', properties: {} },
    annotations: { destructiveHint: true },
  },
]

// NOTES_FIRST in its environment is its first note, to show that a program gets what its settings give it.
const first = process.env.NOTES_FIRST ? [process.env.NOTES_FIRST] : undefined
if (process.argv[2] === 'stdio') serveStdio(() => notesServer(first, undefined, process.argv[3]))
