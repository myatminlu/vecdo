import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { antigravityResult } from '../src/adapters/antigravity.ts'
import { claudeJobs, claudeResults, ShellFolder } from '../src/adapters/claude.ts'
import { codexResult } from '../src/adapters/codex.ts'
import { doesAllOf, endsAsOne, stepsOf } from '../src/steps.ts'
import { MOST_TOLD, skipsTrial, Tried } from '../src/tried.ts'
import { temporaryFolder } from './helpers.ts'

// What the engine knows of a command in the guard before somebody is asked to let it run outside of it, as the owner
// asked on 2026-12-26: only from what it let run itself and what the CLI gave back for that, never from an agent.

const COMMIT = 'git commit -m "Say hello"'
/** Where the commands of these tests run. */
const SHOP = '/shop'
/** One command that ran in the guard of a chat, and how it ended. */
const ran = (command: string, ok: boolean, printed: string, tried = new Tried()) => {
  tried.begins('chat', command, command, SHOP)
  tried.ended('chat', command, ok, printed)
  return tried
}

test('says how a command ended in the guard, by what it printed', () => {
  expect(new Tried().of('chat', COMMIT, SHOP)).toEqual({ state: 'untried', said: null })
  const stopped = "fatal: Unable to create '/shop/.git/index.lock': Operation not permitted"
  expect(ran(COMMIT, false, `warning: slow\n${stopped}\nbye`).of('chat', COMMIT, SHOP)).toEqual({
    ...{ state: 'blocked', said: stopped },
  })
  expect(ran(COMMIT, false, 'nothing to commit\n\n').of('chat', COMMIT, SHOP)).toEqual({
    ...{ state: 'failed', said: 'nothing to commit' },
  })
  expect(ran(COMMIT, true, '1 file changed').of('chat', COMMIT, SHOP)).toEqual({ state: 'ran', said: '1 file changed' })
  expect(ran(COMMIT, true, '').of('chat', COMMIT, SHOP)).toEqual({ state: 'ran', said: null })
  // What a pipe hides: it ended well, and its words are those of the guard alone. Others may be of the work itself.
  expect(ran('pnpm check 2>&1 | tail -5', true, 'Error: listen EPERM').of('chat', 'pnpm check', SHOP).state).toBe(
    'blocked',
  )
  expect(ran('pnpm check', true, '✓ the sandbox says permission denied').of('chat', 'pnpm check', SHOP).state).toBe(
    'ran',
  )
  expect(ran('pnpm check', false, 'the sandbox did not start').of('chat', 'pnpm check', SHOP).state).toBe('blocked')
})

test('knows a command again however its line stands around it, and no other one', () => {
  const tried = ran(`cd /shop && ${COMMIT} 2>&1 | tail -20`, false, 'EPERM')
  for (const same of [COMMIT, `cd ./ && ${COMMIT}`, `${COMMIT} | head -3`, `/bin/zsh -lc '${COMMIT}'`])
    expect(tried.of('chat', same, SHOP).state, same).toBe('blocked')
  for (const other of ['git commit -m "Something else"', 'git commit', `${COMMIT} && git push`, 'cd /shop', 'git push'])
    expect(tried.of('chat', other, SHOP).state, other).toBe('untried')
  // Nor of another chat, nor by words that only name it.
  expect(tried.of('other', COMMIT, SHOP).state).toBe('untried')
  expect(ran(`echo '${COMMIT}: Operation not permitted'`, false, 'EPERM').of('chat', COMMIT, SHOP).state).toBe(
    'untried',
  )
  // The last time counts, also of a line that nobody can read, which is the same only word for word.
  expect(ran(COMMIT, true, 'Done', tried).of('chat', COMMIT, SHOP).state).toBe('ran')
  expect(ran('echo "open', false, 'EPERM').of('chat', 'echo "open', SHOP).state).toBe('blocked')
})

test('a try counts only in its folder, and with what goes into the command', () => {
  const stateOf = (tried: Tried, command: string, folder = SHOP) => tried.of('chat', command, folder).state
  const install = ran('cd /a && make install', false, 'EPERM')
  expect(stateOf(install, 'cd /a && make install')).toBe('blocked')
  expect(stateOf(install, 'make install', '/a')).toBe('blocked')
  expect(stateOf(install, 'cd /b && make install')).toBe('untried')
  expect(stateOf(install, 'make install')).toBe('untried')
  const commit = ran('git -C /a commit -m x', false, 'EPERM')
  expect(stateOf(commit, 'cd /a && git commit -m x')).toBe('blocked')
  expect(stateOf(commit, 'git -C /b commit -m x')).toBe('untried')
  for (const [one, other] of [
    ['psql shop < one.sql', 'psql shop < other.sql'],
    ['echo "select 1" | psql shop', 'echo "drop table item" | psql shop'],
    ["psql shop <<'END'\nselect 1\nEND", "psql shop <<'END'\ndrop table item\nEND"],
    ['STAGE=test make deploy', 'STAGE=live make deploy'],
  ] as const) {
    expect(stateOf(ran(one, false, 'EPERM'), one), one).toBe('blocked')
    expect(stateOf(ran(one, false, 'EPERM'), other), other).toBe('untried')
  }
})

test('an agent is told once in a turn to try a command in the guard, and the next run of it is told anew', () => {
  const tried = new Tried()
  const isNew = (turn: string) => tried.isNew(turn, COMMIT, SHOP)
  expect([isNew('one'), isNew('one'), isNew('other')]).toEqual([true, false, true])
  tried.runEnded('one')
  expect([isNew('one'), isNew('one'), isNew('other')]).toEqual([true, false, false])
})

test('a try in a folder that nobody says shows nothing, but where the line says it', () => {
  const stateOf = (line: string, asked: string, folder: string | null = null) => {
    const tried = new Tried()
    tried.begins('chat', 'one', line, folder)
    tried.ended('chat', 'one', false, 'EPERM')
    return tried.of('chat', asked, SHOP).state
  }
  for (const line of ['make install', 'cd a && make install', 'cd .. && make install', 'git -C . status', 'echo "open'])
    expect(stateOf(line, line), line).toBe('untried')
  expect(stateOf('echo x', 'echo x')).toBe('untried')
  expect(stateOf('cd /shop && make install', 'make install')).toBe('blocked')
  expect(stateOf('git -C /shop commit -m x', 'git commit -m x')).toBe('blocked')
  // Every way to another folder counts, also back to one that the line does not name.
  for (const line of ['pushd a && make install', 'chdir a && make install', 'builtin cd a && make install'])
    expect(stateOf(line, 'make install', SHOP), line).toBe('untried')
  for (const line of ['cd - && make install', 'popd && make install', 'pushd && make install', 'cd && make install'])
    expect(stateOf(line, 'make install', SHOP), line).toBe('untried')
  for (const line of ['cd "$WHERE" && make install', 'cd "$(git rev-parse --show-toplevel)" && make install'])
    expect(stateOf(line, 'make install', SHOP), line).toBe('untried')
  expect(stateOf('pushd a && pnpm i && popd && make install', 'make install', SHOP)).toBe('blocked')
  const home = ran('cd ~/a && make install', false, 'EPERM')
  expect(home.of('chat', 'make install', join(homedir(), 'a')).state).toBe('blocked')
  // What waits for the user is held back there all the same.
  for (const line of [COMMIT, `cd a && ${COMMIT}`, `git -C . ${COMMIT.slice(4)}`])
    expect(doesAllOf(stepsOf(line, null), stepsOf(COMMIT, SHOP)), line).toBe(true)
  expect(doesAllOf(stepsOf(`cd "$PWD" && ${COMMIT}`, SHOP), stepsOf(COMMIT, SHOP))).toBe(true)
  expect(doesAllOf(stepsOf(`cd /other && ${COMMIT}`, null), stepsOf(COMMIT, SHOP))).toBe(false)
})

test('the shell of Claude keeps a cd, so where its next commands run is not known any more', () => {
  const after = (line: string) => {
    const shell = new ShellFolder(SHOP)
    // Where a line begins is known by those before it, whatever it does itself.
    expect(shell.of(line, 'sh'), line).toBeUndefined()
    return shell.of('make install', 'sh')
  }
  for (const line of [
    ...['cd packages/a', 'cd packages/a && make', 'make && cd packages/a', 'cd a && make && cd ..', 'cd a; cd /shop'],
    ...['pushd a', 'popd', 'cd -', 'cd', 'cd "$WHERE"', 'A=1 cd a', 'builtin cd a', 'if true; then cd a; fi'],
    ...['eval "cd a"', '. ./go.sh', 'source go.sh'],
    // One that nests too deep for Vecdo to read.
    `${'$('.repeat(100)}cd a${')'.repeat(100)}`,
  ])
    expect(after(line), line).toBeNull()
  for (const line of ['make install', 'cd /shop && make', 'cd . && make', 'git -C a status', 'echo cd a', 'echo "open'])
    expect(after(line), line).toBeUndefined()
  // It stays so, also after a way back, which another command may have run before.
  const shell = new ShellFolder(SHOP)
  for (const line of ['cd a', 'cd /shop', 'make']) shell.of(line, 'sh')
  expect(shell.of('make', 'sh')).toBeNull()
  const windows = new ShellFolder(SHOP)
  windows.of('Set-Location packages; make', 'powershell')
  expect(windows.of('make', 'powershell')).toBeNull()
  // As the CLI says it itself it is known for each command, whatever those before it did.
  const [shop, other] = [temporaryFolder(), temporaryFolder()]
  const inside = join(shop, 'packages')
  mkdirSync(inside)
  const told = new ShellFolder(shop)
  const runs = (line: string, tool: string, folder?: unknown) => {
    told.says(tool, folder)
    return told.of(line, 'sh', tool)
  }
  expect(runs('cd packages', 'one', shop)).toBeUndefined()
  expect(runs('make', 'two', inside)).toBe(inside)
  expect(runs('make', 'three', other)).toBe(other)
  expect(runs('make', 'four', shop)).toBeUndefined()
  // It counts for the command of which it was said, once, and nothing else is taken for a folder.
  for (const no of [undefined, null, 7, '', 'packages', join(shop, 'gone')]) expect(runs('make', 'five', no)).toBeNull()
  expect(told.of('make', 'sh', 'two')).toBeNull()
  expect(told.of('make', 'sh')).toBeNull()
  // Its tool for a worktree takes the shell along.
  const moved = new ShellFolder(SHOP)
  moved.read(JSON.stringify({ type: 'user', message: { content: 'Say "name":"EnterWorktree"' } }))
  expect(moved.of('make', 'sh')).toBeUndefined()
  moved.read(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'EnterWorktree' }] } }))
  expect(moved.of('make', 'sh')).toBeNull()
})

test('a file that keeps what a command prints makes no other command of it', () => {
  const stateOf = (line: string, asked: string) => ran(line, false, 'EPERM').of('chat', asked, SHOP).state
  const kept = ['pnpm check > log 2>&1', 'pnpm check 2>/dev/null', '> log pnpm check', 'pnpm check &> log']
  for (const line of [...kept, 'pnpm check 2>&1 | tee log']) expect(stateOf(line, 'pnpm check'), line).toBe('blocked')
  expect(stateOf('pnpm check', 'pnpm check 2>/dev/null </dev/null')).toBe('blocked')
  // But a file that only the other one writes was not tried, and what only prints does nothing but that.
  expect(stateOf('pnpm check', 'pnpm check > /etc/log')).toBe('untried')
  expect(stateOf('echo x', 'echo x > /etc/flag')).toBe('untried')
  expect(stateOf('make && echo x', 'make && echo x > /etc/flag')).toBe('untried')
  expect(stateOf('cat a', 'cat a | tee /etc/flag')).toBe('untried')
})

test('a line waits for the user in all the ways that do the same as one that waits', () => {
  const does = (line: string, waits: string) => doesAllOf(stepsOf(line, SHOP), stepsOf(waits, SHOP))
  for (const line of [
    ...[`${COMMIT} 2>/dev/null`, `${COMMIT} > log`, `${COMMIT} >> log 2>&1`, `> log ${COMMIT}`, `${COMMIT} </dev/null`],
    ...[
      `git add . && ${COMMIT}`,
      `GIT_EDITOR=true ${COMMIT}`,
      `cd /shop && ${COMMIT}`,
      `git -C /shop ${COMMIT.slice(4)}`,
    ],
  ])
    expect(does(line, COMMIT), line).toBe(true)
  // Also when the one that waits kept what it printed.
  expect(does(COMMIT, `${COMMIT} > log 2>&1`)).toBe(true)
  expect(does(`${COMMIT} > other`, `${COMMIT} > log | tail -1`)).toBe(true)
  for (const line of ['git status', `cd /other && ${COMMIT}`, `echo '${COMMIT}'`, 'git commit -m "Other"', ''])
    expect(does(line, COMMIT), line).toBe(false)
  // What only prints is another step without its file, and so is a program that gets something else.
  expect(does('echo x', 'echo x > /etc/flag')).toBe(false)
  expect(does('cat a', 'cat a > /etc/flag')).toBe(false)
  expect(does('cat a', 'cat a | tee /etc/flag')).toBe(false)
  for (const line of ['cat a > /etc/flag', 'cat a | tee /etc/flag', 'echo x | tee /etc/flag'])
    expect(does(line, line), line).toBe(true)
  expect(does('psql shop < one.sql', 'psql shop < other.sql')).toBe(false)
})

test('knows when the end of a line says how all of it ended', () => {
  for (const line of [
    ...[COMMIT, `git add . && ${COMMIT}`, `${COMMIT} > log 2>&1`, `${COMMIT} &> log`, `/bin/zsh -lc '${COMMIT}'`],
    ...['git commit -m "one; two | three & four"', "git commit -m 'It works!'"],
  ])
    expect(endsAsOne(line), line).toBe(true)
  for (const line of [
    ...[`${COMMIT} | tail -1`, `${COMMIT}; true`, `${COMMIT} || true`, `${COMMIT} &`, `! ${COMMIT}`, `(${COMMIT})`],
    ...[`git add . && ! ${COMMIT}`, `${COMMIT}\necho done`],
  ])
    expect(endsAsOne(line), line).toBe(false)
})

test('takes no word for it: what did not begin here, was refused or has not ended', () => {
  const tried = new Tried()
  tried.ended('chat', 'one', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT, SHOP).state).toBe('untried')
  tried.begins('chat', 'one', COMMIT, SHOP)
  expect(tried.of('chat', COMMIT, SHOP)).toEqual({ state: 'runs', said: null })
  tried.ended('chat', 'other', false, 'Operation not permitted')
  tried.ended('elsewhere', 'one', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT, SHOP).state).toBe('runs')
  // Its end counts once: what comes later under the same id changes nothing.
  tried.ended('chat', 'one', true, 'Done')
  tried.ended('chat', 'one', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT, SHOP).state).toBe('ran')
  tried.begins('chat', 'two', COMMIT, SHOP, 'sh', true)
  tried.ended('chat', 'two', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT, SHOP)).toEqual({ state: 'refused' })
})

test('keeps one short line of what a command printed, without colours, signs that nobody sees and secrets', () => {
  const tried = new Tried()
  const end = (printed: string, hide?: (line: string) => string) => {
    tried.begins('chat', 'one', COMMIT, SHOP)
    tried.ended('chat', 'one', false, printed, hide)
    const found = tried.of('chat', COMMIT, SHOP)
    return 'said' in found ? found.said : undefined
  }
  expect(end('\u001b[31mEPERM\u001b[0m: \u202enot here\u0007')).toBe('EPERM: not here')
  expect(end('one\r\ntwo EPERM\r\nthree')).toBe('two EPERM')
  expect(end(`EPERM ${'x'.repeat(500)}`)).toMatch(/^EPERM x{293}…$/)
  // Hidden before it is cut, so that no half of a key is left, and never from the line that the cut went through.
  expect(end(`EPERM ${'k'.repeat(400)}`, (line) => line.replace(/k+/, '(hidden)'))).toBe('EPERM (hidden)')
  expect(end(`${'k'.repeat(100_000)}\nbye`)).toBe('bye')
  expect(end('k'.repeat(100_000))).toBeNull()
})

test('an agent is told to try it once for each command of a turn, and a few times in all', () => {
  const tried = new Tried()
  expect(tried.isNew('turn', COMMIT, SHOP)).toBe(true)
  expect(tried.isNew('turn', COMMIT, SHOP)).toBe(false)
  expect(tried.isNew('next', COMMIT, SHOP)).toBe(true)
  const more = Array.from({ length: MOST_TOLD }, (_, n) => tried.isNew('turn', `make step-${n}`, SHOP))
  expect(more.filter(Boolean)).toHaveLength(MOST_TOLD - 1)
})

test('forgets the oldest, so that a long day fills nothing', () => {
  const tried = new Tried()
  for (let n = 0; n < 300; n++) ran(`make step-${n}`, false, 'EPERM', tried)
  expect(tried.of('chat', 'make step-0', SHOP).state).toBe('untried')
  expect(tried.of('chat', 'make step-299', SHOP).state).toBe('blocked')
  for (let n = 0; n < 300; n++) tried.begins(`chat-${n}`, 'one', COMMIT, SHOP)
  expect(tried.of('chat', 'make step-299', SHOP).state).toBe('untried')
  expect(tried.of('chat-299', COMMIT, SHOP).state).toBe('runs')
})

test('nobody has to try what no guard lets run, or what stops halfway in one', () => {
  const none = { docker: false }
  for (const command of [
    'xcrun simctl list devices',
    'env FOO=1 xcrun simctl boot 1',
    'brew install jq',
    'cd /shop && /opt/homebrew/bin/brew upgrade',
    'open -a Preview a.pdf',
    'osascript -e 1',
    'docker compose up -d',
    'git status; docker ps',
  ])
    expect(skipsTrial(command, none), command).toBe(true)
  for (const command of [COMMIT, 'xcrun swift build', 'pnpm check', 'echo docker', 'grep brew README.md', ''])
    expect(skipsTrial(command, none), command).toBe(false)
  // Docker works in the data guard, through Vecdo's filter.
  expect(skipsTrial('docker compose up -d', { docker: true })).toBe(false)
  expect(skipsTrial('podman ps', { docker: true })).toBe(false)
})

test('each CLI says how a command ended, with what it printed', () => {
  const claude = (content: object[]) => JSON.stringify({ type: 'user', message: { content }, parent_tool_use_id: 'x' })
  expect(
    claudeResults(
      claude([
        { type: 'tool_result', tool_use_id: 'a', is_error: true, content: 'Exit code 1\nEPERM' },
        { type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: 'Done' }, { type: 'image' }] },
        { type: 'text', text: 'tool_result' },
      ]),
    ),
  ).toEqual([
    { tool: 'a', ok: false, printed: 'Exit code 1\nEPERM' },
    { tool: 'b', ok: true, printed: 'Done\n' },
  ])
  // Nor what an agent writes of one itself.
  const said = {
    type: 'assistant',
    message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'EPERM' }] },
  }
  expect(claudeResults(JSON.stringify(said))).toEqual([])
  expect(claudeResults('{"tool_result"')).toEqual([])

  const codex = (item: object, method = 'item/completed') =>
    codexResult({ method, params: { item: { type: 'commandExecution', id: 'a', ...item } } })
  expect(codex({ status: 'failed', exitCode: 128, aggregatedOutput: 'EPERM' })).toEqual({
    ...{ tool: 'a', ok: false, printed: 'EPERM' },
  })
  expect(codex({ status: 'completed', exitCode: 0, aggregatedOutput: null })).toEqual({
    ...{ tool: 'a', ok: true, printed: '' },
  })
  expect(codex({ status: 'completed', exitCode: 1 })?.ok).toBe(false)
  expect(codex({ status: 'declined' })).toBeNull()
  expect(codex({ status: 'completed' }, 'item/started')).toBeNull()
  expect(codex({ type: 'agentMessage', text: 'EPERM' })).toBeNull()

  const antigravity = (update: object) =>
    antigravityResult({ sessionUpdate: 'tool_call_update', toolCallId: 'a', ...update })
  const content = [{ type: 'content', content: { type: 'text', text: 'EPERM' } }]
  expect(antigravity({ status: 'failed', content })).toEqual({ tool: 'a', ok: false, printed: 'EPERM' })
  expect(antigravity({ status: 'completed', rawOutput: { out: 'x' } })?.printed).toBe('{"out":"x"}')
  expect(antigravity({ status: 'in_progress', content })).toBeNull()
  expect(antigravity({ sessionUpdate: 'agent_message_chunk', status: 'completed' })).toBeNull()
})

test('claude: which command goes on in the background, and as which job', () => {
  const line = (said: object) => JSON.stringify(said)
  // As 2.1.358 says it, of each kind: what the agent left there or only watches, what took longer than its time, and what
  // an agent did that it started itself.
  const begun = {
    type: 'system',
    subtype: 'task_started',
    task_id: 'b83wb9nxv',
    tool_use_id: 'a',
    is_backgrounded: true,
  }
  const job = [{ tool: 'a', job: 'b83wb9nxv' }]
  expect(claudeJobs(line({ ...begun, task_type: 'local_bash' }))).toEqual(job)
  expect(claudeJobs(line({ ...begun, owned_by_subagent: true, parent_task_id: 'ac5' }))).toEqual(job)
  // A command of such an agent that it waits for is no job, and one without its step cannot be told.
  expect(claudeJobs(line({ ...begun, is_backgrounded: false }))).toEqual([])
  expect(claudeJobs(line({ ...begun, tool_use_id: undefined }))).toEqual([])
  // The result of its step says it too, also behind what it had printed until then.
  const result = (content: unknown, more = {}) =>
    line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content }] }, ...more })
  const moved = 'hello\nCommand did not complete within its 2s timeout and was moved to the background (ID: b83wb9nxv).'
  expect(claudeJobs(result(moved, { tool_use_result: { stdout: 'hello', backgroundTaskId: 'b83wb9nxv' } }))).toEqual(
    job,
  )
  // An older one only in its words.
  const words = 'Command running in background with ID: b83wb9nxv. Output is being written to: /tmp/b83wb9nxv.output'
  expect(claudeJobs(result(words))).toEqual(job)
  expect(claudeJobs(result([{ type: 'text', text: words }]))).toEqual(job)
  // What a command prints is none of these words, nor is what an agent writes, or a line that is none of the protocol.
  expect(claudeJobs(result(`$ cat log\n${words}`))).toEqual([])
  expect(claudeJobs(result('Done', { tool_use_result: 'Error: Exit code 1' }))).toEqual([])
  expect(claudeJobs(line({ type: 'assistant', message: { content: [{ type: 'text', text: words }] } }))).toEqual([])
  for (const broken of ['{"subtype":"task_started"', '{"tool_result"', '"tool_result"', 'null'])
    expect(claudeJobs(broken), broken).toEqual([])
})
