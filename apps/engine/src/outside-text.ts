import type { ToolKind } from '@vecdo/protocol'

// Which steps of an agent read text from outside: a page of the web, an issue, what a server of others says. Somebody
// else wrote that text, and it may want something of the agent, so a task that read it is marked (authority.ts), and
// Vecdo Bot lets less of it go on by itself. A page of this computer is the user's own work. Rather once too often: what
// a mark costs is a question to the user. It does not see all of it: a script in a file that reads a page by itself, a
// package that is installed, what others pushed to the project's own server, or a note of a marked task says nothing of
// it. So nothing rests on the mark alone: what could do harm that no Undo takes back is the user's without it too.

/** An address that is not of this computer. */
const ELSEWHERE =
  /\b(?:https?|ftp|wss?):\/\/(?!(?:[^/\s@]*@)?(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|[\w-]+\.localhost)(?=[:/?#\s"'`)]|$))/i
/** Programs that show a page. */
const SHOWS = /(?:^|[\s;&|(`"'/])(?:curl|wget|xh|xhs|https?|lynx|w3m|links|aria2c)(?:\.exe)?\s/i
const POWERSHELL = /\b(?:invoke-webrequest|invoke-restmethod|iwr|irm)\b/i
/** Code that gets a page, like that of node -e or python3 -c, beside an address. */
const FETCHES =
  /\b(?:fetch|urlopen|urlretrieve|axios|httpx|aiohttp|got|undici|open-uri|file_get_contents|Net::HTTP|LWP::\w+)\b|\b(?:requests|https?|superagent)\.(?:get|post|request|Session)\b/
/** The repository that gh gets before or after its first word, like in gh -R owner/shop issue view 3. */
const REPO = String.raw`(?:(?:-R\s*|--repo[\s=])\S+\s+)*`
/**
 * What of GitHub has words of others: issues, comments, reviews, the code of a pull request, another repository, the log
 * of a run and what a search finds.
 */
const GITHUB = new RegExp(
  String.raw`(?:^|[\s;&|(\x60"'/])(?:gh|glab)\s+${REPO}(?:(?:issue|pr|mr|gist|release|discussion|repo)\s+${REPO}(?:view|list|status|diff|checkout|clone|download)\b|run\s+${REPO}(?:view\b.*--log|download\b)|search\s|api\s)`,
  'i',
)
/** What a registry of packages says of one: its authors wrote it. */
const REGISTRY = /(?:^|[\s;&|(`"'/])(?:npm|pnpm|yarn|bun)\s+(?:view|info|show|search|v)\s+[^-\s]/
/**
 * What git gets from a server, with the words after it. Each option of git before it fits in one way only: where one fits
 * in two, a line of many takes longer with each, up to forever.
 */
const GIT_GETS =
  /(?:^|[\s;&|(`"'/])git\s+(?:-[Cc]\s+\S+\s+|-(?![Cc]\s)[\w-]+(?:=\S+)?\s+)*(clone|fetch|pull|submodule\s+add)\b([^\n;|&]*)/g
const SERVER = /\b(?:https?|ssh|git|ftps?):\/\/|(?:^|[\s"'])[\w.-]+@[\w.-]+:/
const JSON_FIELDS = /--json[\s=]+["']?([\w,]+)/i
const WORDS_OF_OTHERS = /body|comments|reviews|title|text|author/i

/**
 * What of outside a step reads, in a word for the user, `null` when it reads nothing from there. `title`: as the
 * adapter shows it: the command, or the server and the tool. `hub`: the name of Vecdo's own server, whose tools say it
 * themselves when they read a page.
 */
export function readsOutside(kind: ToolKind, title: string, hub: string): string | null {
  if (kind === 'web') return 'the web'
  if (kind === 'other') {
    const server = /^([^:\n]{1,60}): \S/.exec(title)?.[1]
    return server && server !== hub ? server : null
  }
  if (kind !== 'command') return null
  const github = GITHUB.exec(title)
  if (github) {
    // Only its state, its branch or its checks, like `gh pr view --json state`.
    const fields = JSON_FIELDS.exec(title)?.[1]
    if (!fields || WORDS_OF_OTHERS.test(fields)) return 'GitHub'
  }
  if (REGISTRY.test(title)) return 'a registry of packages'
  if (getsOthers(title)) return 'another repository'
  if (FETCHES.test(title) && ELSEWHERE.test(title)) return 'the web'
  if (!SHOWS.test(title) && !POWERSHELL.test(title)) return null
  // Without an address in clear words, nobody can tell which page it is.
  return ELSEWHERE.test(title) || !/\b(?:https?:\/\/)?(?:localhost|127\.\d|0\.0\.0\.0|\[::1?\])/i.test(title)
    ? 'the web'
    : null
}

/**
 * Whether git gets what others wrote: a repository by its address, a pull request by its number, or another remote than
 * `origin`, which is the project's own and what every task fetches.
 */
function getsOthers(line: string): boolean {
  return [...line.matchAll(GIT_GETS)].some(([, verb = '', rest = '']) => {
    if (SERVER.test(rest)) return !/:\/\/(?:localhost|127\.|\[::1)/.test(rest)
    if (!/^(?:fetch|pull)$/.test(verb)) return false
    const [remote] = rest.split(/\s+/).filter((word) => word !== '' && !/^(?:-|\d*>|\d+$)/.test(word))
    return (
      /\b(?:pull|merge-requests)\/\d+/.test(rest) || (remote !== undefined && !/^["']?(?:origin|\.)["']?$/.test(remote))
    )
  })
}
