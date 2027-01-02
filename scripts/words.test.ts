import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { expect, test } from 'vitest'
import { parseAst } from 'vitest/node'

// Nobody knew what "a login" is, as the owner found on 2026-12-28. What a user reads says "account", or "connected
// account" in a heading and where it could be another one, "sign in" for what they do, "API key" for what costs money with
// every use, and "Claude account" beside one on GitHub. Names in the code, the database, the protocol and comments keep
// the old word, and so do the parameters of tools. This finds it where somebody reads it: in the texts of the code, which
// the screens, the terminal, the notifications, the agents and Vecdo Bot get, and in the documents. What an agent reads it
// says to the user.

const ROOT = join(import.meta.dirname, '..')

/** "login", "logins", "logged in", "log out", "log into", "logs you in" and the like, also over the end of a line. */
const OLD_WORD = /\blog(?:s|ged|ging)?[\s-]*(?:(?:back|you|them)\s+)?(?:into|(?:in|out|off)s?)\b/gi
/** A command is called what its program calls it. Those of Vecdo stay, because people and their scripts use them. */
const COMMANDS = /\b(?:gh auth|codex|npm|vecdo accounts|vecdo mcp|vecdo nonstop) login\b/g

/** What may keep the word, by file, with why. Each has to be there still, so that nothing stays allowed for nothing. */
const ALLOWED: { why: string; in: Record<string, string[]> }[] = [
  {
    why: 'An example of what somebody asks an agent for, or of what it built: the page of a product where people log in',
    in: {
      'apps/cli/src/main.ts': ['vecdo new "Fix the login"'],
      'apps/desktop/src/renderer/settings/AppearancePage.tsx': ['the error on the login page clearer'],
      'apps/engine/src/browser.ts': ['"The new login page, after the fix"'],
      'apps/engine/src/task-tools.ts': ['"The new login page, after the fix"'],
      'apps/engine/skills/show-ui-first/SKILL.md': ['"Login page — 3 designs"'],
    },
  },
  {
    why: 'The last word of a command of Vecdo or the name of a parameter, where the rest of it stands elsewhere',
    in: {
      'apps/cli/src/main.ts': ['"servers off" or "login on"'],
      'apps/cli/src/print.ts': ['tell, awake, docker, servers or login, with on or off'],
      'apps/engine/src/vecdo-bot-tools.ts': ['Leave login out, and the task starts'],
      'apps/engine/src/vecdo-bot-words.ts': ['Give new_task its id in login.'],
    },
  },
  {
    why: 'Tells the bot, and who checks its steps, what the user means who still says it',
    in: {
      'apps/engine/src/vecdo-bot-board.ts': [
        'call one of these accounts a login',
        'The login of a product that a task',
      ],
      'apps/engine/src/vecdo-bot-words.ts': [
        'People also call it a login, which means the same.',
        'The login or an account of a product that a task',
      ],
    },
  },
  {
    why: 'What two models were measured with. Whoever changes a word of it measures them again first',
    in: { 'apps/engine/src/line-reader-words.ts': ['the logins of a browser', 'a program that uses its own login'] },
  },
  {
    why: 'Commands of other programs, endings of files and names of fields by which the engine reads a text. Nobody is told them',
    in: {
      'apps/engine/src/changes-there.ts': ['login logout up down prune'],
      'apps/engine/src/comes-in.ts': ['txt log out err csv'],
      'apps/engine/src/secrets-in-text.ts': ['email login id'],
    },
  },
  {
    why: 'macOS calls it so',
    in: {
      'apps/engine/src/instructions.ts': ['crontab, at or a login item'],
      'docs/sandbox.md': ['add a login item', 'a job, a login item, cron and at'],
    },
  },
  {
    why: 'The words of a provider, quoted',
    in: { 'docs/faq.md': ['to offer Claude.ai login into their own applications'] },
  },
  {
    why: 'It is about writing into a log',
    in: { 'apps/engine/skills/code-quality-check/references/quality-dimensions.md': ['per-iteration logging in hot'] },
  },
  {
    why: 'Nobody reads it: a file, a field, a query or a word of a command of another program, which the engine looks for',
    in: {
      'apps/engine/src/asks.ts': ['log in'],
      'apps/engine/src/full-permission.ts': ['login logout signin'],
      'apps/engine/src/github.ts': ['author { login }', '{id, login, name}'],
      'apps/engine/src/goes-live.ts': ['creator { login }', '.owner.login end', '.creator.login}'],
      'apps/engine/src/guard.ts': ['Login Data', 'logins\\\\.json', 'logins-backup\\\\.json'],
      'apps/engine/src/line-runs.ts': ['--posix --login --verbose'],
      'apps/engine/src/plain-lines.ts': ['hosts.yml logins.json key4.db'],
      'apps/engine/src/policy.ts': [
        'deprecate login logout config',
        'help login logout whoami',
        '.login .logout .config',
      ],
      'apps/engine/src/script-loads.ts': ['let logout mapfile'],
      'apps/engine/src/step-names.ts': ['|auth login|'],
      'apps/engine/src/web-requests.ts': ['login-options'],
    },
  },
]

/** Pages that no user is meant to read. */
const NOT_FOR_USERS = [
  'AGENTS.md', // the rules for who writes the code, which name things as the code does
  'THIRD_PARTY_NOTICES.md', // the words of others
  'docs/engine-needs-for-ui.md', // a list from when the app was built
]

/** The files in a folder and in those below it, with "/" on every system. None where there is no such folder. */
const filesIn = (folder: string, ends: RegExp): string[] =>
  existsSync(join(ROOT, folder))
    ? readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
        .map((path) => join(folder, path).split(sep).join('/'))
        .filter((path) => ends.test(path))
    : []

const CODE = [
  ...['apps', 'packages'].flatMap((all) => readdirSync(join(ROOT, all)).map((name) => `${all}/${name}/src`)),
  ...['apps/cli/bin', 'npm/vecdo/bin', 'npm/vecdo/lib'],
].flatMap((folder) => filesIn(folder, /\.(tsx?|js)$/))
const PAGES = [
  ...readdirSync(ROOT).filter((name) => name.endsWith('.md')),
  ...['docs', 'npm', 'apps/engine/skills'].flatMap((folder) => filesIn(folder, /\.md$/)),
].filter((page) => !NOT_FOR_USERS.includes(page))

/** A text as it stands in a file, and where it begins there. */
interface Text {
  at: number
  text: string
}
interface Node {
  type: string
  start: number
  end: number
  [field: string]: unknown
}
/** What stands between two values of a template. */
type Part = Node & { value: { raw: string } }
const isNode = (value: unknown): value is Node => typeof (value as Node | null)?.type === 'string'

/** What a screen reader or a tooltip says, also when it is a single word. */
const SAID = /^(?:aria-label|title|alt|label|placeholder)$/
/** Whether somebody reads it. A single small word is a value of the code, like the kind of an account or a request. */
const isRead = (text: string) => /\s/.test(text.trim()) || /^[A-Z]/.test(text)
const partsOf = (template: Node) => template.quasis as Part[]
const isReadNode = (node: unknown) =>
  isNode(node) &&
  (node.type === 'TemplateLiteral'
    ? isRead(
        partsOf(node)
          .map((part) => part.value.raw)
          .join('…'),
      )
    : typeof node.value === 'string' && isRead(node.value))

/** Whether a small word in this field of a node is read all the same, because it goes into a text or onto the screen. */
function isShown(node: Node, field: string, around: Node | null, shown: boolean): boolean {
  if (node.type === 'TemplateLiteral') return field === 'expressions' && (shown || isReadNode(node))
  if (node.type === 'BinaryExpression')
    return node.operator === '+' && (shown || isReadNode(node.left) || isReadNode(node.right))
  // One of two texts to choose from is a text too, like in `isKey ? 'API key' : 'login'`.
  if (node.type === 'ConditionalExpression')
    return field !== 'test' && (shown || isReadNode(node.consequent) || isReadNode(node.alternate))
  if (node.type === 'JSXAttribute') return SAID.test((node.name as { name?: string }).name ?? '')
  if (node.type === 'JSXExpressionContainer') return shown || around?.type !== 'JSXAttribute'
  return shown && /^(?:Logical|Parenthesized|TSAs|TSNonNull|TSSatisfies)Expression$/.test(node.type)
}

/** The texts in code that somebody reads, without comments and names. */
function textsOf(code: string, lang: 'ts' | 'tsx' | 'js'): Text[] {
  const texts: Text[] = []
  const add = (raw: string, from: number) => texts.push({ at: code.indexOf(raw, from), text: raw })
  const walk = (value: unknown, around: Node | null, shown: boolean) => {
    if (Array.isArray(value)) for (const one of value) walk(one, around, shown)
    if (!isNode(value)) return
    if (value.type === 'JSXText') add(code.slice(value.start, value.end), value.start)
    if (value.type === 'Literal' && typeof value.value === 'string' && (shown || isRead(value.value)))
      add(code.slice(value.start + 1, value.end - 1), value.start)
    if (value.type === 'TemplateLiteral' && (shown || isReadNode(value)))
      for (const part of partsOf(value)) add(part.value.raw, part.start)
    for (const [name, field] of Object.entries(value))
      if (typeof field === 'object') walk(field, value, isShown(value, name, around, shown))
  }
  walk(parseAst(code, { lang }), null, false)
  return texts
}

const blank = (text: string) => text.replace(/[^\n]/g, ' ')
/** What a page says, with the comments in its examples, but without code and the addresses of links. */
const proseOf = (page: string): string =>
  page
    .replace(/^[ \t]*```[\s\S]*?^[ \t]*```[ \t]*$/gm, (example) =>
      example.replace(/^(.*?)((?:^|\s)#\s.*)?$/gm, (_, code: string, comment = '') => blank(code) + comment),
    )
    .replace(/`[^`\n]+`/g, blank)
    .replace(/\]\([^)\s]*\)/g, blank)

const langOf = (file: string) => (file.endsWith('.tsx') ? 'tsx' : file.endsWith('.ts') ? 'ts' : 'js')
/** Where somebody reads the old word in a file, without what may keep it. `used` gets what it left out. */
function oldWordsIn(file: string, content: string, allowed: string[] = [], used = new Set<string>()): string[] {
  if (content.search(OLD_WORD) < 0) return []
  const texts = file.endsWith('.md') ? [{ at: 0, text: proseOf(content) }] : textsOf(content, langOf(file))
  return texts.flatMap(({ at, text }) => {
    let rest = text.replace(COMMANDS, blank)
    for (const one of allowed)
      if (rest.includes(one)) {
        used.add(one)
        rest = rest.replaceAll(one, blank)
      }
    return [...rest.matchAll(OLD_WORD)].map(({ 0: word, index }) => {
      const line = content.slice(0, at + index).split('\n').length
      const around = text.slice(Math.max(0, index - 40), index + word.length + 40)
      return `${file}:${line}: …${around.replace(/\s+/g, ' ')}…`
    })
  })
}

const INSTEAD =
  'Say "account" for it, "connected account" in a heading and where it could be another one, "sign in" for what they do, "sign-in" for what a program keeps of it, and "API key" for what costs money. What has to keep the word goes into ALLOWED, with why.'

test('nobody reads "login" in Vecdo: it is an account, to which they sign in', () => {
  const unused: string[] = []
  const found = [...CODE, ...PAGES].flatMap((file) => {
    const allowed = ALLOWED.flatMap((one) => one.in[file] ?? [])
    const used = new Set<string>()
    const words = oldWordsIn(file, readFileSync(join(ROOT, file), 'utf8'), allowed, used)
    unused.push(...allowed.filter((one) => !used.has(one)).map((one) => `${file}: ${one}`))
    return words
  })
  expect(found, INSTEAD).toEqual([])
  expect(unused, 'ALLOWED names what is not there any more. Take it out.').toEqual([])
  const files = new Set([...CODE, ...PAGES])
  expect(ALLOWED.flatMap((one) => Object.keys(one.in)).filter((file) => !files.has(file))).toEqual([])
})

test('it finds the word in each place where somebody reads it, and nowhere else', () => {
  const read = [
    'throw new Error(\'There is no login "Work"\')',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: it is code
    'const said = `${count} logins yet`',
    "const label = 'Login'",
    "const kind = isKey ? 'API key' : 'login'",
    "const names = { login: 'a login', key: 'an API key' }",
    'const page = <p>You are logged\n  in as Ana</p>',
    'const button = <button aria-label="login" />',
    "const help = 'Log out, or log in again'",
    "const help = 'Log into GitHub'",
    "const help = 'Vecdo logs you in'",
    // A small word alone, where it goes into a text or onto the screen.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: it is code
    "const said = `${count} ${count === 1 ? 'login' : 'logins'}`",
    "const said = 'Remove the ' + (isKey ? 'key' : 'login')",
    "const page = <p>Use this {isKey ? 'key' : 'login'}</p>",
    "const button = <button aria-label={isKey ? 'key' : 'login'} />",
  ]
  for (const code of read) expect(oldWordsIn('a.tsx', code), code).not.toEqual([])
  const own = [
    '// Which login does it',
    "import { login } from './login.ts'",
    "if (account.kind === 'login') await client.request('account.login', { id: login.id })",
    "const problem = isRefused ? 'login' : 'offline'",
    "const page = <Page kind={isKey ? 'key' : 'login'}>{kind === 'login' && <Login />}</Page>",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: it is code
    'const said = `${login.label} is an account`',
    'const help = \'Sign in again: vecdo accounts login "Work", or gh auth login\'',
  ]
  for (const code of own) expect(oldWordsIn('a.tsx', code), code).toEqual([])

  const page = [
    'Add an [account](docs/login.md) with `vecdo accounts login`.',
    '```bash',
    'npm login      # the login you already have',
    '```',
    'One login is enough.',
  ].join('\n')
  expect(oldWordsIn('a.md', page).map((one) => one.split(': ')[0])).toEqual(['a.md:3', 'a.md:5'])
  // What may keep the word in one place keeps it nowhere else.
  expect(oldWordsIn('a.ts', "say('Fix the login', 'Fix the login of Ana')", ['Fix the login of Ana'])).toHaveLength(1)
})
