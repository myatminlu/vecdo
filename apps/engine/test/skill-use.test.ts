import type { AgentEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { AntigravityParser } from '../src/adapters/antigravity.ts'
import { claudeParser } from '../src/adapters/claude.ts'
import { codexParser } from '../src/adapters/codex.ts'
import { skillOfFile } from '../src/adapters/skill-use.ts'

// When an agent uses a skill, which the chat shows on a line of its own. The samples are what the CLIs wrote in real
// tasks (Claude Code 2.1.340, Antigravity), with their folders made neutral, and for Codex, which has no event of its
// own for it, a command item of its app-server as its own types say (0.174.0).

/** Only what the chat shows of tools and skills. */
const steps = (events: AgentEvent[]) =>
  events.filter(({ type }) => type === 'skill.used' || type === 'tool.started' || type === 'tool.finished')

test('claude: its own tool for skills is a skill on a line of its own, and its result shows nowhere', () => {
  const parse = claudeParser('/home/me/shop')
  const used = parse(
    JSON.stringify({
      type: 'assistant',
      message: {
        model: 'claude-opus-5-5',
        id: 'msg_011ChkX9UrFSNgMR582QECxd',
        type: 'message',
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_01PvXsZHBDBPdtNoqY897Z4w',
            name: 'Skill',
            input: { skill: 'code-quality-check', args: 'Review branch feat/scaffold vs origin/dev' },
            caller: { type: 'direct' },
          },
        ],
        stop_reason: null,
        usage: {
          input_tokens: 4,
          cache_creation_input_tokens: 2218,
          cache_read_input_tokens: 208797,
          output_tokens: 3,
        },
      },
      parent_tool_use_id: null,
      session_id: 'f5ab9957-4c30-4de0-9d34-d22c6e2a6620',
    }),
  )
  expect(steps(used)).toEqual([{ type: 'skill.used', name: 'code-quality-check' }])
  const result = parse(
    JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_01PvXsZHBDBPdtNoqY897Z4w',
            content: 'Launching skill: code-quality-check',
          },
        ],
      },
      parent_tool_use_id: null,
      tool_use_result: { success: true, commandName: 'code-quality-check' },
    }),
  )
  expect(steps(result)).toEqual([])
  // Other tools stay tools.
  const read = parse(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [{ type: 'tool_use', id: 'toolu_2', name: 'Read', input: { file_path: '/home/me/shop/README.md' } }],
      },
      parent_tool_use_id: null,
    }),
  )
  expect(steps(read)).toEqual([{ type: 'tool.started', id: 'toolu_2', kind: 'read', title: 'README.md' }])
})

/** An item of Codex's app-server for a command, as its types say (0.174.0). */
const command = (id: string, line: string, actions: object[], status = 'inProgress') => ({
  ...{ id, type: 'commandExecution', pluginId: null, scriptPath: null, command: `/bin/zsh -lc "${line}"` },
  ...{ cwd: '/home/me/shop', processId: null, source: 'agent', status, commandActions: actions },
  ...{ aggregatedOutput: null, exitCode: null, durationMs: null },
})
const read = (line: string, path: string) => ({ type: 'read', command: line, name: 'SKILL.md', path })

test('codex: reading the SKILL.md of a skill it was given is using that skill, and a SKILL.md elsewhere is a file', () => {
  const skills = '/home/me/.agents/skills'
  const parse = codexParser('/home/me/shop', [skills, '/home/me/.codex/skills/.system'])
  const event = (method: string, item: object) => ({ method, params: { threadId: 't', turnId: 'u', item } })
  const line = `sed -n '1,200p' ${skills}/release-notes/SKILL.md`
  const only = command('call_1', line, [read(line, `${skills}/release-notes/SKILL.md`)])
  expect(steps(parse(event('item/started', only)))).toEqual([{ type: 'skill.used', name: 'release-notes' }])
  expect(steps(parse(event('item/completed', { ...only, status: 'completed' })))).toEqual([])
  // Codex's own skills, below its folder of system skills.
  const system = '/home/me/.codex/skills/.system/skill-creator/SKILL.md'
  expect(
    steps(parse(event('item/started', command('call_2', `cat ${system}`, [read(`cat ${system}`, system)])))),
  ).toEqual([{ type: 'skill.used', name: 'skill-creator' }])
  // A command that does more is a command as well.
  const more = command('call_3', `cat ${skills}/release-notes/SKILL.md && ls`, [
    read(`cat ${skills}/release-notes/SKILL.md`, `${skills}/release-notes/SKILL.md`),
    { type: 'listFiles', command: 'ls', path: null },
  ])
  expect(steps(parse(event('item/started', more))).map(({ type }) => type)).toEqual(['skill.used', 'tool.started'])
  expect(steps(parse(event('item/completed', { ...more, status: 'completed' })))).toEqual([
    { type: 'tool.finished', id: 'call_3', ok: true },
  ])
  // The SKILL.md of a repository that the task works on is no skill it uses.
  const own = command('call_4', 'cat skills/draft/SKILL.md', [
    read('cat skills/draft/SKILL.md', 'skills/draft/SKILL.md'),
  ])
  expect(steps(parse(event('item/started', own))).map(({ type }) => type)).toEqual(['tool.started'])
})

test('antigravity: reading the SKILL.md of a skill it was given is using that skill, its other files are files', () => {
  const skills = '/home/me/vecdo/skills/66632317c16bc33b'
  const parser = new AntigravityParser('/home/me/vecdo/workspaces/vecdo/logo', [skills])
  const call = (id: string, path: string) => ({
    ...{ sessionUpdate: 'tool_call', toolCallId: id, name: 'read_file', args: { Path: path }, status: 'in_progress' },
    ...{ kind: 'read', title: `File ../../../skills/66632317c16bc33b/${path.split('/').slice(-2).join('/')}` },
    ...{ locations: [{ path }], rawInput: { Path: path } },
  })
  const skill = call('call_3865428132922095250', `${skills}/show-ui-first/SKILL.md`)
  expect(steps(parser.parse(skill))).toEqual([{ type: 'skill.used', name: 'show-ui-first' }])
  const done = { sessionUpdate: 'tool_call_update', toolCallId: 'call_3865428132922095250', status: 'completed' }
  expect(steps(parser.parse(done))).toEqual([])
  // Another file of the skill is read like any file.
  const template = call('call_8514694712656720330', `${skills}/show-ui-first/template.html`)
  expect(steps(parser.parse(template)).map(({ type }) => type)).toEqual(['tool.started'])
})

test('a SKILL.md is a skill only right below one of the folders of skills', () => {
  const roots = ['/home/me/.agents/skills']
  expect(skillOfFile('/home/me/.agents/skills/pdf/SKILL.md', roots, '/home/me/shop')).toBe('pdf')
  expect(skillOfFile('/home/me/.agents/skills/pdf/README.md', roots, '/home/me/shop')).toBeNull()
  expect(skillOfFile('/home/me/.agents/skills/pdf/scripts/SKILL.md', roots, '/home/me/shop')).toBeNull()
  expect(skillOfFile('../.agents/skills/pdf/SKILL.md', roots, '/home/me/shop')).toBe('pdf')
  expect(skillOfFile('/home/me/shop/skills/pdf/SKILL.md', roots, '/home/me/shop')).toBeNull()
})
