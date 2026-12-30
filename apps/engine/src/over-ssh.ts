// What a call of ssh asks for, by its words as ssh itself reads them: its options stand before the host and after it,
// also together in one word, up to the first word that is none, and all after that is the line that runs there. So
// `ssh shop-1 -t 'rm -rf /srv'` runs rm, and `ssh -vp 22 shop-1 ls` reads.

/** A call of ssh, by its words. */
export interface AskedOfSsh {
  /** The host as it stands, with its user, `null` without one. */
  host: string | null
  /** The line that runs there, `null` for a shell. */
  line: string | null
  /** Nothing comes in, by -n, or by -f, which is -n too. */
  closed: boolean
  /** It only says something of itself or its settings, like -V and -G. */
  shows: boolean
  /** It opens a tunnel, or a connection for others, besides or without the line. */
  opens: boolean
  /** Vecdo knows each option as one that only says how to connect: none runs a program here or gives it a variable. */
  known: boolean
  /** The host is the one of that name to the ssh of the user: nothing here says that it is another one. */
  direct: boolean
  /** The file of settings that it reads in place of those of the user. */
  settings: string | null
  /** The commands of its settings that run here, like ProxyCommand. */
  runsHere: string[]
}

/** The options of ssh that stand alone, and those that take the rest of their word or the next one. */
const ALONE = new Set('1246AaCfGgKkMNnqsTtVvXxYy')
const VALUED = new Set('BbcDEeFIiJLlmOopPQRSWw')
/** Those with which it opens something, or drives a connection that is there, and a part of a server by its name. */
const OPENS = new Set('DLNORWsw')
/** Those that do more here than to connect: a log in a file, and a library that it loads. */
const MORE_HERE = new Set('EI')

/** The settings of -o that only say how to connect, in small letters. */
const CONNECTS = new Set(
  `addkeystoagent addressfamily batchmode bindaddress bindinterface challengeresponseauthentication checkhostip
  ciphers compression connectionattempts connecttimeout controlmaster controlpath controlpersist escapechar
  exitonforwardfailure forwardagent forwardx11 globalknownhostsfile gssapiauthentication hashknownhosts
  hostbasedauthentication hostkeyalgorithms hostkeyalias hostname identitiesonly identityagent identityfile ipqos
  kbdinteractiveauthentication kexalgorithms loglevel macs numberofpasswordprompts passwordauthentication
  permitlocalcommand port preferredauthentications proxyjump pubkeyacceptedalgorithms pubkeyacceptedkeytypes
  pubkeyauthentication requesttty serveralivecountmax serveraliveinterval stricthostkeychecking tcpkeepalive
  updatehostkeys user userknownhostsfile verifyhostkeydns visualhostkey`.split(/\s+/),
)
/** Those that run a command here. */
const RUNS_HERE = new Set(['proxycommand', 'localcommand', 'knownhostscommand'])
/** Those by which the host may be another one than it says, also through a connection that is there already. */
const ELSEWHERE = new Set(['hostname', 'proxyjump', 'proxycommand', 'hostkeyalias', 'controlpath'])

/** What ssh does with its words, without `ssh` itself. */
export function askedOfSsh(words: readonly string[]): AskedOfSsh {
  const asked: AskedOfSsh = {
    ...{ host: null, line: null, closed: false, shows: false, opens: false, known: true, direct: true },
    ...{ settings: null, runsHere: [] },
  }
  let command: string | undefined
  let at = 0
  let ended = false

  const set = (setting: string) => {
    const [, name = '', value = ''] = /^\s*"?([A-Za-z]\w*)"?\s*(?:=|\s)\s*([\s\S]*)$/.exec(setting) ?? []
    const keyword = name.toLowerCase()
    if (keyword === 'remotecommand') command ??= value
    else if (RUNS_HERE.has(keyword)) asked.runsHere.push(value)
    else if (!CONNECTS.has(keyword)) asked.known = false
    if (ELSEWHERE.has(keyword)) asked.direct = false
  }
  const use = (letter: string, value: string) => {
    if (OPENS.has(letter)) asked.opens = true
    if (MORE_HERE.has(letter) || (!ALONE.has(letter) && !VALUED.has(letter))) asked.known = false
    if (/[nf]/.test(letter)) asked.closed = true
    if (/[VGQ]/.test(letter)) asked.shows = true
    if (/[FJS]/.test(letter)) asked.direct = false
    if (letter === 'F') asked.settings = value
    if (letter === 'o') set(value)
  }
  const options = () => {
    for (; at < words.length; ) {
      const word = words[at] ?? ''
      if (!/^-./.test(word)) return
      at++
      if (word === '--') {
        ended = true
        return
      }
      for (let n = 1; n < word.length; n++) {
        const letter = word[n] ?? ''
        if (!VALUED.has(letter)) {
          use(letter, '')
          continue
        }
        use(letter, word.slice(n + 1) || (words[at++] ?? ''))
        break
      }
    }
  }

  options()
  if (at < words.length) {
    asked.host = words[at++] ?? ''
    // After -- it takes none any more.
    if (!ended) options()
  }
  asked.line = at < words.length ? words.slice(at).join(' ') : (command ?? null)
  return asked
}

/** Whether a word names a host for ssh, like root@shop-1, [2001:db8::1] or ssh://root@shop-1:22. */
export const isHost = (word: string): boolean =>
  /^(?:ssh:\/\/)?(?:[\w.+-]+@)?(?:[A-Za-z\d][\w.-]*|\[?[\da-fA-F:]*:[\da-fA-F:.]*(?:%\w+)?\]?)(?::\d+)?\/?$/.test(word)

/** The servers for git alone, on which ssh runs no command: `ssh -T git@github.com` says whether a key is known there. */
export const isGitServer = (host: string): boolean =>
  /^git@(?:(?:ssh\.)?github\.com|(?:altssh\.)?gitlab\.com|bitbucket\.org|codeberg\.org)$/i.test(host)
