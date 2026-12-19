import { readdirSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/**
 * What make and gmake run, read from the Makefile of the project, as the freedom fixes A3 found make deploy judged by
 * the name of its goal alone: the recipes of the goals and of what they need, from the Makefile and what it includes,
 * with its variables and functions, and what $(shell …) runs while make reads it. Each a line of sh, which the policy
 * judges like the line itself. A value that Vecdo cannot tell is $VECDO_MAKE_VALUE, which the policy cannot read
 * either, and a variable of the environment is the same variable of sh, which the shell reads the same way.
 */

/** The text of a file as the line finds it: `written` when the line writes it, `undefined` when it is not there. */
export type MakeRead = (path: string) => { text: string | null | undefined; written: boolean }

export type MakeRun = {
  /** Where the recipes run, the folder of -C. */
  folder: string
  lines: string[]
  /** What make runs cannot be read first, like a Makefile that the line writes or $(eval …). */
  unread: boolean
}

/** A value that Vecdo cannot tell, which the policy cannot read either. */
const UNKNOWN = '$VECDO_MAKE_VALUE'

/** At most so many lines that make runs: past them, what it runs is not read. */
const MAX_LINES = 200

/** At most so many files of make, with what they include. */
const MAX_FILES = 20

/** The options of make that take the next word as their value, or the rest of the word. */
const VALUED_LONG = new Set([
  '--directory',
  '--file',
  '--makefile',
  '--include-dir',
  '--old-file',
  '--assume-old',
  '--what-if',
  '--new-file',
  '--assume-new',
  '--eval',
])

/** What make takes for some variables that no file sets. */
const DEFAULTS: Record<string, string> = {
  CC: 'cc',
  CXX: 'c++',
  CPP: 'cc -E',
  AR: 'ar',
  AS: 'as',
  LD: 'ld',
  RM: 'rm -f',
  SHELL: '/bin/sh',
  '.SHELLFLAGS': '-c',
}

type Rule = {
  targets: string[]
  prereqs: string[]
  recipe: string[]
  pattern: boolean
  /** The pattern of the targets of a static pattern rule, like %.o of $(OBJS): %.o: %.c. */
  staticPattern?: string
}

type State = {
  folder: string
  read: MakeRead
  given: Map<string, string>
  goals: string[]
  vars: Map<string, { text: string; simple: boolean }>
  targetVars: Map<string, Map<string, string>>
  rules: Rule[]
  first?: string
  shells: string[]
  files: number
  oneshell: boolean
  unread: boolean
}

type Context = {
  state: State
  target?: string
  prereqs?: string[]
  stem?: string
  /** The variables of a target, of $(call …) and of $(foreach …), over those of the files. */
  own?: Map<string, string>
}

/**
 * What make or gmake runs with these words, in this folder. `null` when it runs nothing, like make --version. `env`:
 * the variables that the line sets for it; `unsure`: the folder of the call is not known, like after cd "$X";
 * `setsHome`: the line sets HOME, so ~ is not known.
 */
export function makeRuns(
  args: string[],
  folder: string,
  read: MakeRead,
  { env = {}, unsure = false, home }: { env?: Record<string, string>; unsure?: boolean; home: string | null },
): MakeRun | null {
  const unread = (where = folder): MakeRun => ({ folder: where, lines: [], unread: true })
  // Variables that make reads more files, variables or options from: those that name files or set variables, not
  // MAKEFLAGS=-j8.
  const flags = ['MAKEFLAGS', 'GNUMAKEFLAGS', 'MFLAGS'].flatMap((name) => env[name] ?? [])
  const naming = (word: string, n: number) =>
    /^--(file|makefile|eval|directory|include-dir)\b/.test(word) ||
    ((/^-[^-]/.test(word) || (n === 0 && /^[a-zA-Z]+$/.test(word))) && /[fCEI]/.test(word.replace(/^-/, '')))
  if (env.MAKEFILES !== undefined || flags.some((value) => /[$`=]/.test(value) || words(value).some(naming)))
    return unread()
  const dirs: string[] = []
  const files: string[] = []
  const goals: string[] = []
  const given = new Map<string, string>()
  let dry = false
  let options = true
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    const assignment = /^([^\s=:+?!-][^\s=:+?!]*)\s*(?::{1,3}=|\+=|\?=|!=|=)(.*)$/s.exec(arg)
    if (assignment) {
      given.set(assignment[1] ?? '', assignment[2] ?? '')
      continue
    }
    if (!options || !arg.startsWith('-') || arg === '-') {
      goals.push(arg)
      continue
    }
    if (arg === '--') {
      options = false
      continue
    }
    if (/^--(version|help)$/.test(arg) || /^-[vh]$/.test(arg)) return null
    if (/^--(dry-run|just-print|recon|question|touch)$/.test(arg)) {
      dry = true
      continue
    }
    if (arg.startsWith('--')) {
      const [option = '', value] = arg.split(/=(.*)/s, 2)
      const taken = value ?? (VALUED_LONG.has(option) ? (args[++n] ?? '') : undefined)
      if (option === '--directory') dirs.push(taken ?? '')
      else if (option === '--file' || option === '--makefile') files.push(taken ?? '')
      else if (option === '--eval') return unread()
      else if (/^--(jobs|load-average|max-load)$/.test(option) && value === undefined && numeric(args[n + 1])) n++
      continue
    }
    // A cluster of letters, like -sC sub or -kj4: a letter that takes a value takes the rest of the word, or the next.
    for (let i = 1; i < arg.length; i++) {
      const letter = arg[i] ?? ''
      if ('CfIoWE'.includes(letter)) {
        const value = arg.slice(i + 1) || (args[++n] ?? '')
        if (letter === 'C') dirs.push(value)
        else if (letter === 'f') files.push(value)
        else if (letter === 'E') return unread()
        break
      }
      if ('jlO'.includes(letter)) {
        if (arg.slice(i + 1) === '' && letter !== 'O' && numeric(args[n + 1])) n++
        break
      }
      if ('ntq'.includes(letter)) dry = true
    }
  }
  // After cd to a folder that Vecdo cannot tell, only an absolute -C says where it is.
  let where = folder
  let known = !unsure
  for (const dir of dirs) {
    const named = dir.replace(/^~(?=\/|$)/, home ?? '~')
    if (/[$`]/.test(dir) || named.startsWith('~')) return unread()
    if (isAbsolute(named)) known = true
    else if (!known) return unread()
    where = resolve(where, named)
  }
  if (!known) return unread()
  const state: State = {
    folder: where,
    read,
    given,
    goals,
    vars: new Map(),
    targetVars: new Map(),
    rules: [],
    shells: [],
    files: 0,
    oneshell: false,
    unread: false,
  }
  const names = files.length > 0 ? files : ['GNUmakefile', 'makefile', 'Makefile']
  let found = false
  for (const name of names) {
    if (name === '-' || /[$`]/.test(name)) return unread(where)
    const { text, written } = read(resolve(where, name))
    // One that the line writes, or that Vecdo cannot read, like one of 200 KB.
    if (written || text === null) return unread(where)
    if (text === undefined) {
      // One that -f names and is not there may be made by what runs before, in a way that Vecdo does not see.
      if (files.length > 0) return unread(where)
      continue
    }
    found = true
    readFile(text, state, 0)
    if (files.length === 0) break
  }
  // No Makefile: make runs nothing, unless one is made before it runs, like by ./configure from Makefile.in.
  if (!found) {
    const made = ['GNUmakefile.in', 'makefile.in', 'Makefile.in', 'Makefile.am'].some(
      (name) => read(resolve(where, name)).text !== undefined,
    )
    return made ? unread(where) : { folder: where, lines: [], unread: false }
  }
  if (state.unread) return unread(where)
  const lines = [...state.shells.map((text) => expand(text, { state }))]
  const recipes = new Set<string>()
  const seen = new Set<string>()
  const visit = (target: string, own: Map<string, string> | undefined, depth: number) => {
    if (seen.has(target) || depth > 50 || recipes.size > MAX_LINES) return
    seen.add(target)
    const explicit = state.rules.filter((rule) => !rule.pattern && rule.targets.includes(target))
    const ways = explicit.map((rule) => ({
      rule,
      stem: rule.staticPattern === undefined ? '' : (stemOf(rule.staticPattern, target) ?? ''),
    }))
    // A file without a recipe of its own: the pattern rules that match it, unless it is there already.
    if (!explicit.some((rule) => rule.recipe.length > 0) && !isThere(resolve(where, target))) {
      for (const rule of state.rules.filter((one) => one.pattern)) {
        const stem = rule.targets.map((pattern) => stemOf(pattern, target)).find((one) => one !== null)
        if (stem !== undefined && stem !== null) ways.push({ rule, stem })
      }
      const fallback = state.rules.find((rule) => rule.targets.includes('.DEFAULT'))
      if (ways.length === 0 && fallback) ways.push({ rule: fallback, stem: '' })
    }
    const mine = new Map([...(own ?? []), ...(state.targetVars.get(target) ?? [])])
    for (const { rule, stem } of ways) {
      const replaced = rule.pattern || rule.staticPattern !== undefined
      const prereqs = rule.prereqs.map((prereq) => (replaced ? prereq.replace('%', stem) : prereq))
      for (const prereq of prereqs) visit(prereq, mine, depth + 1)
      const context: Context = { state, target, prereqs, stem, own: mine }
      // With -n, -q or -t, only the lines with + or $(MAKE) run.
      const run = rule.recipe.filter((line) => !dry || /^[\s@-]*\+/.test(line) || /\$[({]MAKE[)}]/.test(line))
      const expanded = run.map((line) => expand(line.replace(/^[\s@+-]*/, ''), context))
      if (state.oneshell && expanded.length > 0) recipes.add(expanded.join('\n'))
      else for (const line of expanded) recipes.add(line)
    }
  }
  const goal = expand(state.vars.get('.DEFAULT_GOAL')?.text ?? '', { state }).trim() || state.first
  for (const target of goals.length > 0 ? goals : goal === undefined ? [] : [goal]) visit(target, undefined, 0)
  if (state.unread || recipes.size > MAX_LINES) return unread(where)
  return { folder: where, lines: [...lines, ...recipes].filter((line) => line.trim() !== ''), unread: false }
}

function numeric(word: string | undefined): boolean {
  return word !== undefined && /^\d+(\.\d+)?$/.test(word)
}

function isThere(path: string): boolean {
  try {
    return readdirSync(dirname(path)).includes(basename(path))
  } catch {
    return false
  }
}

/** Reads the text of a file of make into the state: its variables, rules, includes and what $(shell …) runs. */
function readFile(text: string, state: State, depth: number): void {
  state.files++
  if (depth > 5 || state.files > MAX_FILES) {
    state.unread = true
    return
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let rule: Rule | null = null
  let define: { name: string; op: string; body: string[]; nested: number } | null = null
  // Each conditional: whether its lines count now, `null` when Vecdo cannot tell, then both branches do.
  const conditions: { now: boolean | null; taken: boolean | null }[] = []
  const counts = () => conditions.every(({ now }) => now !== false)
  for (let i = 0; i < lines.length && !state.unread; i++) {
    let line = lines[i] ?? ''
    if (define) {
      if (/^\s*endef\b/.test(line) && define.nested === 0) {
        if (counts()) assign(state, define.name, define.op, define.body.join('\n'))
        define = null
      } else {
        if (/^\s*(?:(?:override|export|private)\s+)*define\b/.test(line)) define.nested++
        if (/^\s*endef\b/.test(line)) define.nested--
        define.body.push(line)
      }
      continue
    }
    if (line.startsWith('\t') && rule) {
      let recipe = line.slice(1)
      while (/(^|[^\\])(\\\\)*\\$/.test(recipe) && i + 1 < lines.length)
        recipe = `${recipe.slice(0, -1)}${(lines[++i] ?? '').replace(/^\t/, '')}`
      if (counts()) rule.recipe.push(recipe)
      continue
    }
    while (/(^|[^\\])(\\\\)*\\$/.test(line) && i + 1 < lines.length)
      line = `${line.slice(0, -1)} ${(lines[++i] ?? '').trim()}`
    const plain = withoutComment(line).trim()
    if (plain === '') continue
    const conditional = /^(?:(else)\s*)?(ifeq|ifneq|ifdef|ifndef)?\b\s*(.*)$/.exec(plain)
    if (/^(ifeq|ifneq|ifdef|ifndef)\b/.test(plain)) {
      const now = counts() ? holds(conditional?.[2] ?? '', conditional?.[3] ?? '', state) : false
      conditions.push({ now, taken: now })
      continue
    }
    if (/^else\b/.test(plain)) {
      const last = conditions.at(-1)
      if (!last) continue
      const outer = conditions.slice(0, -1).every(({ now }) => now !== false)
      const asked = conditional?.[2] ? holds(conditional[2], conditional[3] ?? '', state) : true
      last.now = !outer ? false : last.taken === true ? false : last.taken === null || asked === null ? null : asked
      if (last.now !== false) last.taken = last.taken === null || last.now === null ? null : true
      continue
    }
    if (/^endif\b/.test(plain)) {
      conditions.pop()
      continue
    }
    if (!counts()) continue
    // What make runs while it reads, like VERSION := $(shell git describe).
    state.shells.push(...shellsIn(plain))
    if (/\$[({](eval|file)\s/.test(plain)) {
      state.unread = true
      return
    }
    const defining = /^(?:(?:override|export|private)\s+)*define\s+(\S+?)\s*(=|:=|::=|:::=|\+=|\?=|!=)?\s*$/.exec(plain)
    if (defining) {
      define = { name: defining[1] ?? '', op: defining[2] ?? '=', body: [], nested: 0 }
      rule = null
      continue
    }
    const including = /^(-include|sinclude|include)\s+(.*)$/.exec(plain)
    if (including) {
      rule = null
      include(including[1] === 'include', expand(including[2] ?? '', { state }), state, depth)
      continue
    }
    const assigned =
      /^(?:(?:override|export|private|unexport)\s+)*([^\s:#=+?!]+)\s*(:::=|::=|:=|\+=|\?=|!=|=)\s*(.*)$/s.exec(plain)
    if (assigned) {
      rule = null
      assign(state, assigned[1] ?? '', assigned[2] ?? '=', assigned[3] ?? '')
      continue
    }
    const colon = topLevel(plain, ':')
    if (colon < 0) {
      if (!/^(export|unexport|vpath|undefine|override)\b/.test(plain)) rule = null
      continue
    }
    rule = ruleOf(plain, colon, state)
  }
}

/** Whether the condition of ifeq, ifneq, ifdef or ifndef holds: `null` when Vecdo cannot tell. */
function holds(kind: string, text: string, state: State): boolean | null {
  const context = { state }
  if (kind === 'ifdef' || kind === 'ifndef') {
    const name = expand(text.trim(), context)
    const set = state.given.get(name) ?? state.vars.get(name)?.text
    // One that no file sets may come from the environment.
    if (set === undefined) return null
    return (set !== '') === (kind === 'ifdef')
  }
  let left: string
  let right: string
  const parenthesized = /^\((.*)\)$/s.exec(text.trim())
  if (parenthesized) {
    const inner = parenthesized[1] ?? ''
    const comma = topLevel(inner, ',')
    if (comma < 0) return null
    left = inner.slice(0, comma)
    right = inner.slice(comma + 1)
  } else {
    const quoted = /^(["'])(.*?)\1\s+(["'])(.*?)\3$/s.exec(text.trim())
    if (!quoted) return null
    left = quoted[2] ?? ''
    right = quoted[4] ?? ''
  }
  const [a, b] = [expand(left, context).trim(), expand(right, context).trim()]
  if (/\$/.test(a) || /\$/.test(b)) return null
  return (a === b) === (kind === 'ifeq')
}

/** The rule of a line with its first colon, or the variable of a target, like deploy: ENV = prod. */
function ruleOf(plain: string, colon: number, state: State): Rule | null {
  const targets = words(expand(plain.slice(0, colon).replace(/&$/, ''), { state }))
  let rest = plain.slice(colon + 1)
  if (rest.startsWith(':')) rest = rest.slice(1)
  const variable = /^\s*(?:(?:override|export|private)\s+)*([^\s:#=+?!]+)\s*(:::=|::=|:=|\+=|\?=|!=|=)\s*(.*)$/s.exec(
    rest,
  )
  if (variable) {
    const name = expand(variable[1] ?? '', { state })
    const op = variable[2] ?? '='
    let value = variable[3] ?? ''
    if (op === '!=') {
      state.shells.push(value)
      value = `$(shell ${value})`
    }
    for (const target of targets) {
      const own = state.targetVars.get(target) ?? new Map<string, string>()
      const before = own.get(name) ?? state.vars.get(name)?.text
      own.set(name, op === '+=' && before !== undefined ? `${before} ${value}` : value)
      state.targetVars.set(target, own)
    }
    return null
  }
  const semicolon = topLevel(rest, ';')
  const prereqText = semicolon < 0 ? rest : rest.slice(0, semicolon)
  const inline = semicolon < 0 ? null : rest.slice(semicolon + 1).trim()
  const second = topLevel(prereqText, ':')
  const rule: Rule = {
    targets,
    prereqs: words(expand((second < 0 ? prereqText : prereqText.slice(second + 1)).replace('|', ' '), { state })),
    recipe: inline ? [inline] : [],
    pattern: second < 0 && targets.some((target) => target.includes('%')),
  }
  if (second >= 0) rule.staticPattern = expand(prereqText.slice(0, second), { state }).trim()
  if (targets.includes('.ONESHELL')) state.oneshell = true
  state.rules.push(rule)
  const [head] = targets
  if (
    state.first === undefined &&
    head !== undefined &&
    !rule.pattern &&
    !(head.startsWith('.') && !head.includes('/'))
  )
    state.first = head
  return rule
}

/** Sets a variable of a file of make, like X = …, X := …, X += … or X ?= …; the words of the line go first. */
function assign(state: State, rawName: string, op: string, value: string): void {
  const name = expand(rawName, { state })
  if (name === '.RECIPEPREFIX') {
    state.unread = true
    return
  }
  if (name === 'SHELL') {
    const shell = expand(value, { state }).trim()
    if (!/^(\S*\/)?(env\s+)?(sh|bash|zsh|dash|ksh)(\s|$)/.test(shell)) state.unread = true
  }
  const before = state.vars.get(name)
  if (op === '?=' && (before !== undefined || state.given.has(name))) return
  // What make expands at once keeps its $ as $$, so that expanding it later gives the same.
  const now = (text: string) => expand(text, { state }).replaceAll('$', '$$')
  if (op === '!=') {
    state.shells.push(value)
    state.vars.set(name, { text: `$(shell ${value})`, simple: false })
  } else if (op === '+=' && before !== undefined)
    state.vars.set(name, { text: `${before.text} ${before.simple ? now(value) : value}`, simple: before.simple })
  else if (op === '=' || op === '?=' || op === '+=') state.vars.set(name, { text: value, simple: false })
  else state.vars.set(name, { text: now(value), simple: true })
}

/** Reads the files of include, -include or sinclude: one that must be there and is not may be made, so not read. */
function include(must: boolean, names: string, state: State, depth: number): void {
  for (const name of words(names)) {
    if (/[$`]/.test(name)) {
      state.unread = true
      return
    }
    const paths = /[*?[]/.test(name) ? globbed(resolve(state.folder, name)) : [resolve(state.folder, name)]
    for (const path of paths) {
      const { text, written } = state.read(path)
      if (written || text === null || (text === undefined && must)) {
        state.unread = true
        return
      }
      if (text !== undefined) readFile(text, state, depth + 1)
    }
  }
}

/** The files that a pattern of include names, by their last part, like *.mk. */
function globbed(pattern: string): string[] {
  if (/[*?[]/.test(dirname(pattern))) return [pattern]
  const matcher = new RegExp(
    `^${basename(pattern)
      .replace(/[.+^${}()|\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')}$`,
  )
  try {
    return readdirSync(dirname(pattern))
      .filter((name) => matcher.test(name) && !name.startsWith('.'))
      .sort()
      .map((name) => join(dirname(pattern), name))
  } catch {
    return []
  }
}

/** A line of a file of make without its comment, which a \# does not start. */
function withoutComment(line: string): string {
  const at = /(^|[^\\])#/.exec(line)
  return at ? line.slice(0, at.index + (at[1]?.length ?? 0)) : line
}

/** Where a character is first outside $(…) and ${…}, or -1. */
function topLevel(text: string, char: string): number {
  let level = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '(' || c === '{') level++
    else if (c === ')' || c === '}') level = Math.max(0, level - 1)
    else if (c === char && level === 0) return i
  }
  return -1
}

/** Where the ) or } that closes the ( or { at `open` is, or -1. */
function closing(text: string, open: number): number {
  let level = 0
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (c === '(' || c === '{') level++
    else if (c === ')' || c === '}') {
      level--
      if (level === 0) return i
    }
  }
  return -1
}

/** The commands of $(shell …) in a text, as it is written. */
function shellsIn(text: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(/\$([({])shell\s/g)) {
    const end = closing(text, (match.index ?? 0) + 1)
    if (end > 0) found.push(text.slice((match.index ?? 0) + match[0].length, end))
  }
  return found
}

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean)
}

/** The stem of a word by a pattern with %, like main of main.o by %.o: `null` when it does not match. */
function stemOf(pattern: string, word: string): string | null {
  const at = pattern.indexOf('%')
  if (at < 0) return pattern === word ? '' : null
  const [head, tail] = [pattern.slice(0, at), pattern.slice(at + 1)]
  return word.length >= head.length + tail.length && word.startsWith(head) && word.endsWith(tail)
    ? word.slice(head.length, word.length - tail.length)
    : null
}

/** A word by patsubst: what matches `from` becomes `to`, with its stem in place of %. */
function substituted(from: string, to: string, word: string): string {
  const stem = stemOf(from.includes('%') ? from : `%${from}`, word)
  if (stem === null) return word
  return from.includes('%') ? to.replace('%', stem) : `${stem}${to}`
}

/** A text of make with its variables and functions expanded, and $$ as $. */
function expand(text: string, context: Context, depth = 0): string {
  if (!text.includes('$')) return text
  if (depth > 12) return UNKNOWN
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char !== '$') {
      out += char
      continue
    }
    const next = text[i + 1]
    if (next === undefined) break
    if (next === '$') {
      out += '$'
      i++
      continue
    }
    if (next === '(' || next === '{') {
      const end = closing(text, i + 1)
      if (end < 0) return `${out}${UNKNOWN}`
      out += reference(text.slice(i + 2, end), context, depth + 1)
      i = end
      continue
    }
    out += reference(next, context, depth + 1)
    i++
  }
  return out
}

/** What $(…) or $X gives: an automatic variable, a function, a substitution like $(SRC:.c=.o), or a variable. */
function reference(inner: string, context: Context, depth: number): string {
  const automatic = /^([@<^+?*%|])([DF])?$/.exec(inner)
  if (automatic) {
    const [, sign, part] = automatic
    const value =
      sign === '@'
        ? (context.target ?? '')
        : sign === '<'
          ? (context.prereqs?.[0] ?? '')
          : sign === '*'
            ? (context.stem ?? '')
            : sign === '^' || sign === '+' || sign === '?'
              ? (context.prereqs ?? []).join(' ')
              : ''
    if (!part) return value
    return words(value)
      .map((word) => (part === 'D' ? dirname(word) : basename(word)))
      .join(' ')
  }
  const called = /^([a-z][a-z-]*)\s+([\s\S]*)$/.exec(inner)
  if (called && FUNCTIONS.has(called[1] ?? '')) return functionOf(called[1] ?? '', called[2] ?? '', context, depth)
  const substitution = /^([^:=\s]+):([^=]*)=(.*)$/s.exec(inner)
  if (substitution) {
    const [, name = '', from = '', to = ''] = substitution
    const value = variable(expand(name, context, depth), context, depth)
    const [a, b] = [expand(from, context, depth), expand(to, context, depth)]
    return words(value)
      .map((word) => substituted(a, b, word))
      .join(' ')
  }
  return variable(expand(inner, context, depth), context, depth)
}

/** The value of a variable: of the command line, of the target, of the files, of make itself, or of the environment. */
function variable(name: string, context: Context, depth: number): string {
  const { state } = context
  const given = state.given.get(name)
  if (given !== undefined) return expand(given, context, depth)
  const own = context.own?.get(name)
  if (own !== undefined) return expand(own, context, depth)
  const set = state.vars.get(name)
  if (set !== undefined) return expand(set.text, context, depth)
  if (name === 'MAKE') return 'make'
  if (name === 'CURDIR') return state.folder
  if (name === 'MAKECMDGOALS') return state.goals.join(' ')
  if (/^(MAKEFLAGS|MFLAGS|MAKEOVERRIDES|MAKELEVEL)$/.test(name)) return ''
  const fixed = DEFAULTS[name]
  if (fixed !== undefined) return fixed
  // One of the environment, which the shell reads the same way.
  return /^[A-Za-z_]\w*$/.test(name) ? `\${${name}}` : UNKNOWN
}

const FUNCTIONS = new Set(
  `shell info warning error wildcard abspath realpath strip sort firstword lastword word words wordlist dir notdir
  basename suffix addprefix addsuffix subst patsubst filter filter-out findstring join foreach call if or and value
  origin flavor eval file guile let intcmp`.split(/\s+/),
)

/** What a function of make gives. */
function functionOf(name: string, text: string, context: Context, depth: number): string {
  // Commas end the arguments, but for the functions that take all of the text.
  if (name === 'shell') return `$(${expand(text, context, depth)})`
  if (name === 'info' || name === 'warning' || name === 'error') return ''
  if (name === 'eval' || name === 'file') {
    context.state.unread = true
    return ''
  }
  const parts: string[] = []
  let rest = text
  for (let comma = topLevel(rest, ','); comma >= 0; comma = topLevel(rest, ',')) {
    parts.push(rest.slice(0, comma))
    rest = rest.slice(comma + 1)
  }
  parts.push(rest)
  const x = (n: number) => expand(parts[n] ?? '', context, depth)
  const list = (n: number) => words(x(n))
  switch (name) {
    case 'wildcard':
    case 'strip':
      return list(0).join(' ')
    case 'abspath':
    case 'realpath':
      return list(0)
        .map((word) => resolve(context.state.folder, word))
        .join(' ')
    case 'sort':
      return [...new Set(list(0))].sort().join(' ')
    case 'firstword':
      return list(0)[0] ?? ''
    case 'lastword':
      return list(0).at(-1) ?? ''
    case 'word':
      return list(1)[Number(x(0)) - 1] ?? ''
    case 'words':
      return String(list(0).length)
    case 'wordlist':
      return list(2)
        .slice(Number(x(0)) - 1, Number(x(1)))
        .join(' ')
    case 'dir':
      return list(0)
        .map((word) => (word.includes('/') ? word.slice(0, word.lastIndexOf('/') + 1) : './'))
        .join(' ')
    case 'notdir':
      return list(0)
        .map((word) => word.slice(word.lastIndexOf('/') + 1))
        .join(' ')
    case 'basename':
      return list(0)
        .map((word) => word.replace(/\.[^./]*$/, ''))
        .join(' ')
    case 'suffix':
      return list(0)
        .flatMap((word) => /\.[^./]*$/.exec(word)?.[0] ?? [])
        .join(' ')
    case 'addprefix':
      return list(1)
        .map((word) => `${x(0)}${word}`)
        .join(' ')
    case 'addsuffix':
      return list(1)
        .map((word) => `${word}${x(0)}`)
        .join(' ')
    case 'subst':
      return x(0) === '' ? x(2) : x(2).replaceAll(x(0), x(1))
    case 'patsubst':
      return list(2)
        .map((word) => substituted(x(0), x(1), word))
        .join(' ')
    case 'filter':
    case 'filter-out': {
      const patterns = list(0)
      return list(1)
        .filter((word) => patterns.some((pattern) => stemOf(pattern, word) !== null) === (name === 'filter'))
        .join(' ')
    }
    case 'findstring':
      return x(1).includes(x(0)) ? x(0) : ''
    case 'join': {
      const [a, b] = [list(0), list(1)]
      return Array.from({ length: Math.max(a.length, b.length) }, (_, n) => `${a[n] ?? ''}${b[n] ?? ''}`).join(' ')
    }
    case 'foreach': {
      const variable = x(0).trim()
      return list(1)
        .map((word) =>
          expand(
            parts.slice(2).join(','),
            { ...context, own: new Map([...(context.own ?? []), [variable, word]]) },
            depth,
          ),
        )
        .join(' ')
    }
    case 'call': {
      const called = x(0).trim()
      const body = context.state.given.get(called) ?? context.own?.get(called) ?? context.state.vars.get(called)?.text
      if (body === undefined) return ''
      const own = new Map(context.own ?? [])
      own.set('0', called)
      for (let n = 1; n < Math.max(parts.length, 10); n++) own.set(String(n), x(n))
      return expand(body, { ...context, own }, depth)
    }
    case 'if': {
      const condition = x(0).trim()
      if (condition.includes('$')) return UNKNOWN
      return condition !== '' ? x(1) : x(2)
    }
    case 'value': {
      const named = x(0).trim()
      return context.state.vars.get(named)?.text ?? ''
    }
    default:
      return UNKNOWN
  }
}
