import type { Files } from './goes-live.ts'

// Whether what a pull request brings in changes the data of what runs with it, in a way that may take something away: a
// migration that drops, empties, renames or rewrites. Once it is live, no revert brings that back, and the engine keeps no
// copy of a database elsewhere. So a word of the user for everything does not cover it (standing-order.ts): what only adds
// a table or a column goes in with the rest. It goes by a list of what is known to only add, never of what takes away: a
// migration that is code, or says anything else, is the user's. Other code may change data too, so where it says nothing,
// that is no proof: a review of all of the pull request and the independent check look at it besides.

/** Where projects keep the changes of their database, by the tools that are used most, and files that are called so. */
const MIGRATION =
  /(^|\/)(migrations?|migrate|alembic|drizzle|flyway|liquibase|changelogs?)\/|(^|\/)[^/]*migrat[^/]*\.\w+$|\.(sql|ddl)$/i
/** What stands beside them and that nothing runs: words, and what the tools note down for themselves. */
const BESIDE = /\.(mdx?|txt|mako|ini|png|svg|snap)$|(^|\/)(\.gitkeep|migration_lock\.toml)$|(^|\/)meta\/[^/]*\.json$/i
/** The whole of a database as it is to be, which a tool brings about by itself: what is not in it any more goes. */
const SCHEMA = /(^|\/)schema\.(prisma|rb)$|\.prisma$/i
const SQL = /\.sql$/i
/** More of them at once, or a longer one, nobody has looked at one by one. */
const MOST = 30
const LONGEST = 200_000

/**
 * Which file of a pull request may take data away once it is live, `null` for none. `parted`: the files where it parted
 * from the main branch, `head`: those that it brings. `textAt`: the text of a file on one of these sides.
 */
export async function takesData(parts: {
  parted: Files
  head: Files
  textAt: (path: string, side: 'parted' | 'head') => Promise<string>
}): Promise<string | null> {
  const { parted, head, textAt } = parts
  const all = [...new Set([...parted.keys(), ...head.keys()])].filter((path) => parted.get(path) !== head.get(path))
  const schemas = all.filter((path) => SCHEMA.test(path))
  const changed = all.filter(
    (path) => MIGRATION.test(path) && !BESIDE.test(path) && head.has(path) && !SCHEMA.test(path),
  )
  if (schemas.length + changed.length > MOST) return `${changed.length} files that change a database`
  // Some tools bring about what a file of SQL says too, so one that was there may only grow.
  for (const path of [...schemas, ...all.filter((path) => SQL.test(path))]) {
    if (!parted.has(path)) continue
    const after = head.has(path) ? linesOf(await textAt(path, 'head'), path) : []
    if (!onlyGrew(linesOf(await textAt(path, 'parted'), path), after)) return path
  }
  for (const path of changed) {
    const text = await textAt(path, 'head')
    if (text.trim() !== '' && !(SQL.test(path) && text.length <= LONGEST && onlyAdds(text))) return path
  }
  return null
}

/** The lines of a schema that say something, however they are set, and whether another one comes after them or not. */
const linesOf = (text: string, path: string): string[] =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .flatMap((line) => {
      const plain = (SQL.test(path) ? line.replace(/^\s*--.*$/, '') : line.replace(/\/\/.*$/, ''))
        .replace(/\s+/g, ' ')
        .replace(/[ ,]+$/, '')
        .trim()
      return plain === '' ? [] : [plain]
    })

/** Whether all lines of before are still there, in their order: a column that two tables had may be gone from one. */
function onlyGrew(before: string[], after: string[]): boolean {
  let at = 0
  for (const line of after) if (line === before[at]) at++
  return at === before.length
}

/** What stands for a text and for a name in quotes. */
const TEXT = "''"
const NAME = 'q'
/** A name of a table, a type or a column, also with that of its schema. */
const CALLED = String.raw`[\w.]+`
/** The statements that only add something, or only say how the session is, as `statementsOf` gives them. */
const ADDS = [
  /^create (?:(?:temp|temporary|unlogged) )?table (?:if not exists )?[\w.]+ ?\(/,
  /^create (?:unique )?index (?:concurrently )?(?:if not exists )?(?:[\w.]+ )?on /,
  /^create type [\w.]+ as enum ?\([^()]*\)$/,
  /^create (?:schema|sequence|extension) (?:if not exists )?[\w.]+$/,
  /^insert into [\w.]+ ?\([^()]*\) values ?\(/,
  /^comment on /,
  /^(?:begin|commit|end|start transaction|begin transaction|commit transaction)$/,
  /^pragma (?:foreign_keys|defer_foreign_keys) ?= ?\w+$/,
  /^set (?:session |local )?(?!global\b|persist\b)[\w.]+ ?(?:=|to) ?[\w', .-]+$/,
]
const ALTERS = new RegExp(`^alter table (?:if exists )?(?:only )?${CALLED} (.+)$`)
/** What one part of ALTER TABLE may do. */
const ALTER = [
  /^add /,
  new RegExp(`^alter (?:column )?${CALLED} (?:set|drop) not null$`),
  new RegExp(`^alter (?:column )?${CALLED} (?:drop default|set default .+)$`),
  new RegExp(`^validate constraint ${CALLED}$`),
]
/** Where a word of `ELSE` only says what comes later, or is part of what is added. */
const HARMLESS =
  /\bon (?:delete|update) (?:cascade|restrict|set null|set default|no action|current_timestamp)\b|\bon conflict (?:(?!\bdo\b)[^;]){0,300}?\bdo nothing\b|\bdrop (?:not null|default)\b/g
/** What does something else, also in the middle of a statement: not every database needs a sign between two of them. */
const ELSE =
  /\b(?:drop|delete|truncate|update|merge|replace|rename|modify|change|exec|execute|call|do|perform|select|with|copy|load|grant|revoke|owner|disable|attach|detach|go|using|function|procedure|trigger|rule|view)\b/

/** Whether SQL only adds to a database: every statement of it by what is known, and nothing that cannot be read. */
export function onlyAdds(sql: string): boolean {
  const statements = statementsOf(sql)
  return (
    statements?.every((statement) => {
      if (ELSE.test(statement.replace(HARMLESS, ' '))) return false
      const [, does] = ALTERS.exec(statement) ?? []
      // One in the middle is another statement, in a database that needs no sign before it.
      const parts = does === undefined ? [statement] : partsOf(does)
      if (parts.some((part) => /.\balter\b/.test(part))) return false
      if (does !== undefined) return parts.every((part) => ALTER.some((one) => one.test(part)))
      return ADDS.some((one) => one.test(statement))
    }) ?? false
  )
}

/**
 * The statements of SQL in small letters and in one line, without comments, and with signs in the place of its texts and
 * its names in quotes. `null`: it has something that one database reads otherwise than another, or that has no end.
 */
function statementsOf(sql: string): string[] | null {
  let plain = ''
  const parts = /--[^\n]*|\/\*(?!!)[\s\S]*?\*\/|'(?:[^'\\]|'')*'|"(?:[^"\\]|"")*"|`[^`\\]*`|[^'"`$#\\/-]+|[/-]/gy
  let end = 0
  for (const { 0: part, index } of sql.matchAll(parts)) {
    // A star after it would begin a comment that is none, or that some databases run.
    if (part === '/' && sql[index + 1] === '*') return null
    // Some databases read a comment in a comment, and others not, so where this one ends nobody knows.
    if (part.startsWith('/*') && part.includes('/*', 2)) return null
    // Not every database takes a comment without a space, so what stands in it may run. Drizzle has a sign of its own.
    if (part.startsWith('--') && !/^--+(?:\s|$)|^--> statement-breakpoint\s*$/.test(part)) return null
    if (part.startsWith('--') || part.startsWith('/*')) plain += ' '
    else if (part.startsWith("'")) plain += TEXT
    else plain += /^["`]/.test(part) ? NAME : part
    end = index + part.length
  }
  if (end !== sql.length) return null
  return plain
    .toLowerCase()
    .split(';')
    .map((statement) =>
      statement
        .replace(/\s+/g, ' ')
        .replace(/ ?\. ?/g, '.')
        .trim(),
    )
    .filter(Boolean)
}

/** The parts of a statement between its commas, but not those in brackets. */
function partsOf(text: string): string[] {
  const parts = ['']
  let depth = 0
  for (const sign of text) {
    if (sign === '(') depth++
    if (sign === ')') depth--
    if (sign === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += sign
  }
  return parts.map((part) => part.trim())
}
