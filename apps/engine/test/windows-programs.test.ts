import { mkdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, test } from 'vitest'
import { downloadsFirst } from '../src/mcp-servers.ts'
import { SYSTEM_FOLDERS, startable, systemProgram } from '../src/platform.ts'
import { foldersIn, registeredPath, withNewFolders } from '../src/registered-path.ts'
import { temporaryFolder } from './helpers.ts'

// How a program that is not an .exe starts on Windows, where the helper starts nothing else: `startable` looks only at
// files and names, so this is the same on every system.

/** A folder with these files, which run as far as `findOnPath` looks. */
function folderWith(...files: string[]): string {
  const folder = join(temporaryFolder(), 'Program Files', 'some tools')
  mkdirSync(folder, { recursive: true })
  for (const file of files) {
    const path = join(folder, ...file.split('/'))
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '', { mode: 0o755 })
  }
  return folder
}

const NODE = ['node.exe', 'npm.cmd', 'npx.cmd', 'node_modules/npm/bin/npm-cli.js', 'node_modules/npm/bin/npx-cli.js']

test('npx is only npx.cmd on Windows, so Node.js runs its script, with every argument as it is', () => {
  const node = folderWith(...NODE)
  const script = join(node, 'node_modules', 'npm', 'bin', 'npx-cli.js')
  const address = 'https://mcp.example.com/sse?team=1&key=50%'
  expect(startable(['npx', '-y', 'mcp-remote', address], node)).toEqual([
    ...[join(node, 'node.exe'), script, '-y', 'mcp-remote', address],
  ])
  expect(startable(['npx.cmd', '-y', 'one'], node)).toEqual([join(node, 'node.exe'), script, '-y', 'one'])
  expect(startable([join(node, 'npx.cmd'), 'one'], '')).toEqual([join(node, 'node.exe'), script, 'one'])
  // An npm that was updated is in a folder of its own, without a node.exe beside it.
  const updated = folderWith('npx.cmd', 'node_modules/npm/bin/npx-cli.js')
  expect(startable(['npx', 'one'], [updated, node].join(delimiter))).toEqual([
    ...[join(node, 'node.exe'), join(updated, 'node_modules', 'npm', 'bin', 'npx-cli.js'), 'one'],
  ])
})

test('an .exe starts by itself, before any .cmd, and what is not there stays as it is, for Windows to say so', () => {
  const tools = folderWith('uvx.exe', 'uvx.cmd', 'server.cmd')
  expect(startable(['uvx', 'one & two'], tools)).toEqual([join(tools, 'uvx.exe'), 'one & two'])
  expect(startable(['uvx.exe', 'one'], tools)).toEqual(['uvx.exe', 'one'])
  expect(startable(['cmd', '/c', 'npx', 'one'], tools)).toEqual(['cmd', '/c', 'npx', 'one'])
  expect(startable(['npx', 'one'], tools)).toEqual(['npx', 'one'])
  expect(startable(['./server.cmd'], tools)).toEqual(['./server.cmd'])
})

test('any other .cmd runs in cmd.exe, but never with what cmd.exe would read as something else', () => {
  const tools = folderWith('server.cmd', 'old.bat')
  const cmd = [systemProgram('cmd.exe'), '/d', '/c', 'call']
  expect(startable(['server', '--port', '3 4'], tools)).toEqual([...cmd, join(tools, 'server.cmd'), '--port', '3 4'])
  expect(startable(['old'], tools)).toEqual([...cmd, join(tools, 'old.bat')])
  for (const other of ['a&b', 'a|b', '<a', 'a>', 'a^b', 'say "a"', '%PATH%', 'a!', 'a\nb'])
    expect(() => startable(['server', other], tools)).toThrow('it is a .cmd file')
})

test('what was installed since the engine started joins PATH at its end, once, and nothing else changes', () => {
  const [old, node, python] = [temporaryFolder(), temporaryFolder(), temporaryFolder()] as [string, string, string]
  const path = [old, python].join(delimiter)
  const registered = ['', 'not/whole', join(old, 'gone'), `${python}/`, old.toUpperCase(), node, `${node}/`]
  expect(withNewFolders(path, registered)).toBe([old, python, node].join(delimiter))
  expect(withNewFolders(path, [])).toBe(path)
})

test('the folders of PATH are read as Windows says them, with the variables in them', () => {
  const said = [
    '',
    'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
    '    Path    REG_EXPAND_SZ    %SystemRoot%\\system32;C:\\Program Files\\nodejs\\;;%Nothing%\\bin',
    '',
    'HKEY_CURRENT_USER\\Environment',
    '    Path    REG_SZ    %USERPROFILE%\\AppData\\Local\\Programs\\Python',
    '',
  ].join('\r\n')
  expect(foldersIn(said, { SystemRoot: 'C:\\Windows', UserProfile: 'C:\\Users\\မြတ်မင်း' })).toEqual([
    'C:\\Windows\\system32',
    'C:\\Program Files\\nodejs\\',
    '%Nothing%\\bin',
    'C:\\Users\\မြတ်မင်း\\AppData\\Local\\Programs\\Python',
  ])
  expect(foldersIn('ERROR: The system was unable to find the specified registry key or value.')).toEqual([])
})

test.runIf(process.platform === 'win32')('Windows says which folders PATH has', () => {
  expect(registeredPath().map((folder) => folder.toLowerCase())).toContain(SYSTEM_FOLDERS[0]?.toLowerCase())
})

test('a server that npx downloads first has more time to start than one that is there', () => {
  const download = [
    ['npx', '-y', 'a-server'],
    ['cmd', '/c', 'npx', '-y', 'a-server'],
    ['C:\\tools\\uvx.exe', 'a-server'],
  ]
  expect(download.map(downloadsFirst)).toEqual([true, true, true])
  const there = [['node', 'server.js'], ['C:\\npx\\server.exe'], ['docker', 'run', '--rm', 'npx'], null]
  expect(there.map(downloadsFirst)).toEqual([false, false, false, false])
})
