// A small MCP server with notes in memory: a tool that only reads, one without hints and one that deletes. Started with
// "stdio" it is a program, otherwise the tests serve it over HTTP themselves. "stdio <file>" also adds each note to a file.
import { appendFileSync } from 'node:fs'
import { Server } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'

export function notesServer(notes = ['The launch colour is teal.'], calls = [], file = undefined) {
  const server = new Server({ name: 'notes', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler('tools/list', async () => ({
    tools: [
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
    ],
  }))
  server.setRequestHandler('tools/call', async ({ params }) => {
    calls.push(params.name)
    if (params.name === 'add_note') notes.push(String(params.arguments?.text))
    if (params.name === 'add_note' && file) appendFileSync(file, `${params.arguments?.text}\n`)
    if (params.name === 'delete_notes') notes.splice(0)
    const text = params.name === 'read_notes' ? notes.join('\n') || 'No notes' : 'Done'
    return { content: [{ type: 'text', text }] }
  })
  return server
}

// NOTES_FIRST in its environment is its first note, to show that a program gets what its settings give it.
const first = process.env.NOTES_FIRST ? [process.env.NOTES_FIRST] : undefined
if (process.argv[2] === 'stdio') serveStdio(() => notesServer(first, undefined, process.argv[3]))
