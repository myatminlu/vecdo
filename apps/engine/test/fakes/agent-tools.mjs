// What the fake CLIs do with the hub and the skills, after each has found them in its own way.
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

/** The names of the tools of the hub, as an agent sees them. */
export async function hubTools(url, headers) {
  const client = new Client({ name: 'fake-agent', version: '0.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
    return (await client.listTools()).tools.map(({ name }) => name).join(' ')
  } catch (error) {
    return `failed: ${error.message}`
  } finally {
    await client.close()
  }
}

/** Calls a tool of the hub, like an agent does, and gives what it answered. */
export async function callHub(url, headers, name, args) {
  const client = new Client({ name: 'fake-agent', version: '0.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
    const { content } = await client.callTool({ name, arguments: args })
    return content.map((part) => part.text ?? '').join('')
  } catch (error) {
    return `failed: ${error.message}`
  } finally {
    await client.close()
  }
}

/** The names of the skills in some folders, like a CLI reads them: one folder with a SKILL.md per skill. */
export function skillsIn(folders) {
  const names = folders.flatMap((folder) => {
    try {
      return readdirSync(folder).filter((name) => statSync(join(folder, name, 'SKILL.md'), { throwIfNoEntry: false }))
    } catch {
      return []
    }
  })
  return [...new Set(names)].sort().join(' ')
}
