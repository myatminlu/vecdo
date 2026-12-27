import type { Files } from './goes-live.ts'

// Whether what a pull request brings in changes the data of what runs with it, in a way that takes something away: a
// migration that drops, empties, renames or rewrites. Once it is live, no revert brings that back, and the engine keeps no
// copy of a database elsewhere. So a word of the user for everything does not cover it (standing-order.ts): what only adds
// a table or a column goes in with the rest. It goes by what may take something away, so where it says nothing, that is
// no proof: a review of all of the pull request and the independent check look at it besides.

/** Where projects keep the changes of their database, by the tools that are used most. */
const MIGRATION =
  /(^|\/)(migrations?|migrate|alembic|drizzle|flyway|liquibase)\/.*\.(sql|[cm]?[jt]s|py|rb|php|go|exs?|kts?|java|cs|xml|ya?ml)$|\.sql$/i
/** The whole of a database as it is to be, which a tool brings about by itself: what is not in it any more goes. */
const SCHEMA = /(^|\/)schema\.(prisma|rb)$|\.prisma$/i
/** What takes something away or writes over it, in SQL and in the words of those tools. */
const TAKES = [
  /\bdrop\s+(?!not\b|default\b|constraint\b|index\b)\w/i,
  /\btruncate\b|\bdelete\s+from\b|\breplace\s+into\b|\bmerge\s+into\b|\bupdate\s[^;]{1,300}?\sset\s/i,
  /\brename\s+(to|column|table|constraint)\b|\balter\s+(column\s+)?\S{1,100}\s+(set\s+data\s+)?type\b|\bmodify\s+column\b/i,
  /(drop|remove|rename|delete|change|alter|truncate)_?(table|column|field|model|collection|schema|type|index)s?\b/i,
  /\b(run_?python|run_?sql|execute\w*|raw|unprepared?|do)\s*(\(|\$)/i,
]
/** Where the way back of a migration begins, and the way there again: nobody runs the first when it goes live. */
const DOWN =
  /^[ \t]*(?:export\s+|public\s+|async\s+|static\s+|const\s+|function\s+|def\s+|exports\.)*(?:down|downgrade)\b/im
const UP =
  /^[ \t]*(?:export\s+|public\s+|async\s+|static\s+|const\s+|function\s+|def\s+|exports\.)*(?:up|upgrade|change)\b/im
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
  const changed = all.filter((path) => MIGRATION.test(path) && head.has(path) && !SCHEMA.test(path))
  if (schemas.length + changed.length > MOST) return `${changed.length} files that change a database`
  for (const path of schemas) {
    if (!parted.has(path)) continue
    const after = head.has(path) ? new Set(linesOf(await textAt(path, 'head'))) : new Set()
    if (linesOf(await textAt(path, 'parted')).some((line) => !after.has(line))) return path
  }
  for (const path of changed) {
    const text = await textAt(path, 'head')
    if (text.length > LONGEST || TAKES.some((one) => one.test(goesOf(path, text)))) return path
  }
  return null
}

/** The lines of a schema that say something, however they are set. */
const linesOf = (text: string): string[] =>
  text.split('\n').flatMap((line) => {
    const plain = line
      .replace(/\/\/.*$/, '')
      .replace(/\s+/g, ' ')
      .trim()
    return plain === '' ? [] : [plain]
  })

/** What runs of a migration when it goes live: without the lines that are only a comment, and without the way back. */
function goesOf(path: string, text: string): string {
  const isSql = path.toLowerCase().endsWith('.sql')
  const plain = text
    .split('\n')
    .filter((line) => !(isSql ? /^\s*--/ : /^\s*(#|\/\/)/).test(line))
    .join('\n')
  if (isSql) return plain
  const down = DOWN.exec(plain)
  if (!down) return plain
  const after = plain.slice(down.index + down[0].length)
  const up = UP.exec(after)
  return `${plain.slice(0, down.index)}\n${up ? after.slice(up.index) : ''}`
}
