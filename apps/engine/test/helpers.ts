import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import type { ChatEvent, EngineInfo, Family } from '@vecdo/protocol'
import { expect, onTestFinished, vi } from 'vitest'
import type { Secrets } from '../src/secrets.ts'

export function temporaryFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  return folder
}

/** A git repository with one commit. */
export function temporaryRepository(): string {
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'README.md'), '# Test\n')
  const git = (...args: string[]) => execFileSync('git', ['-C', folder, ...args], { stdio: 'pipe' })
  git('init', '--quiet', '--initial-branch=main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'First')
  return folder
}

/** Secrets in the memory of the test, never in the keychain of this computer. */
export function memorySecrets(): Secrets & { kept: Map<string, string> } {
  const kept = new Map<string, string>()
  return {
    kept,
    save: async (id, secret) => void kept.set(id, secret),
    remove: async (id) => void kept.delete(id),
    command: (id) => `echo ${kept.get(id)}`,
    saveText: async (id, text) => void (text === null ? kept.delete(id) : kept.set(id, text)),
    readText: async (id) => kept.get(id) ?? null,
  }
}

export async function connect(engine: Pick<EngineInfo, 'url' | 'token'>): Promise<EngineClient> {
  const client = await EngineClient.connect(engine)
  onTestFinished(() => client.close())
  return client
}

export async function addAccount(
  client: EngineClient,
  family: Family,
  label: string = family,
  home: string | null = null,
) {
  return (await client.request('account.add', { id: randomUUID(), family, label, home })).id
}

/** A chat in a new workspace of a new repository. */
export async function newChat(client: EngineClient) {
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Test' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })
  return { project, workspace, chat }
}

export async function collect(client: EngineClient, chatId: string, afterSeq = 0): Promise<ChatEvent[]> {
  const events: ChatEvent[] = []
  await client.watch(chatId, afterSeq, (event) => events.push(event))
  return events
}

export const isEnd = (e: ChatEvent) => ['turn.finished', 'turn.failed', 'turn.stopped'].includes(e.event.type)

export const ended = (events: ChatEvent[], turns = 1, timeout = 20_000) =>
  vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(turns), { timeout })

export const textOf = (events: ChatEvent[]) =>
  events.map(({ event }) => (event.type === 'text.delta' ? event.text : '')).join('')

/** Whether a process exists. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
