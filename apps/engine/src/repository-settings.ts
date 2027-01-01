// Which settings of a repository are harmless, for the card that adds one (`cards/add-project.ts`). Vecdo runs git in
// the folder of a project itself, outside the data guard: it looks at the files, fetches and merges. A repository that
// came from somewhere else, like in a zip, can have settings that start a program then, or send the sign-in of the user to
// another server. Git gets more such settings with every version, so this is a list of what is known to do neither, and
// what is not on it counts as one that may. Such a repository the user can still add by hand.

/** Any value of these is harmless: they say how git compares, shows, stores or names things. */
const PLAIN = new Set(
  Object.entries({
    // The hooks and fsmonitor Vecdo turns off, and an editor or a pager it never opens (`UNGUARDED_GIT`).
    core: `abbrev autocrlf bare bigfilethreshold checkroundtripencoding checkstat commentchar commentstring commitgraph
      compression createobject deltabasecachelimit editor eol excludesfile filemode filesreflocktimeout fscache fsync
      fsyncmethod fsyncobjectfiles hidedotfiles hookspath ignorecase logallrefupdates longpaths loosecompression
      maxtreedepth multipackindex notesref packedgitlimit packedgitwindowsize packedrefstimeout pager precomposeunicode
      preloadindex protecthfs protectntfs quotepath repositoryformatversion safecrlf sharedrepository sparsecheckout
      sparsecheckoutcone splitindex symlinks trustctime untrackedcache warnambiguousrefs whitespace worktree`,
    author: 'email name',
    branch: 'autosetupmerge autosetuprebase sort',
    checkout: 'defaultremote guess thresholdforparallelism workers',
    commit: 'cleanup gpgsign status template verbose',
    committer: 'email name',
    credential: 'guiprompt interactive usehttppath username',
    diff: `algorithm autorefreshindex colormoved colormovedws context dirstat ignoresubmodules indentheuristic
      interhunkcontext mnemonicprefix noprefix relative renamelimit renames statgraphwidth submodule suppressblankempty
      wordregex wserrorhighlight`,
    extensions: 'compatobjectformat noop objectformat partialclone preciousobjects relativeworktrees worktreeconfig',
    feature: 'experimental manyfiles',
    fetch: `all fsckobjects negotiationalgorithm output parallel prune prunetags recursesubmodules showforcedupdates
      unpacklimit writecommitgraph`,
    gc: `aggressivedepth aggressivewindow auto autodetach autopacklimit bigpackthreshold cruftpacks logexpiry packrefs
      pruneexpire reflogexpire reflogexpireunreachable rerereresolved rerereunresolved worktreepruneexpire
      writecommitgraph`,
    gpg: 'format mintrustlevel',
    http: 'lowspeedlimit lowspeedtime maxrequests postbuffer version',
    i18n: 'commitencoding logoutputencoding',
    index: 'recordendofindexentries recordoffsettable skiphash sparse threads version',
    init: 'defaultbranch',
    lfs: `allowincompletepush concurrenttransfers fetchexclude fetchinclude fetchrecentalways fetchrecentcommitsdays
      fetchrecentrefsdays fetchrecentremoterefs locksverify pruneoffsetdays repositoryformatversion setlockablereadonly
      skipdownloaderrors`,
    log: 'abbrevcommit date decorate diffmerges excludedecoration follow initialdecorationset mailmap showroot',
    maintenance: 'auto autodetach strategy',
    merge: `branchdesc conflictstyle defaulttoupstream directoryrenames ff log renamelimit renames renormalize stat
      suppressdest verbosity`,
    notes: 'displayref mergestrategy rewritemode rewriteref',
    pack: `allowpackreuse compression depth deltacachelimit deltacachesize indexversion island packsizelimit threads
      usebitmaps usebitmapboundarytraversal usepathwalk usesparse window windowmemory writebitmaphashcache writebitmaps
      writereverseindex`,
    protocol: 'version',
    pull: 'ff rebase',
    push: 'autosetupremote default followtags gpgsign recursesubmodules useforceifincludes',
    rebase:
      'abbreviatecommands autosquash autostash forkpoint missingcommitscheck reschedulefailedexec stat updaterefs',
    receive: 'autogc denycurrentbranch denydeletecurrent denydeletes denynonfastforwards fsckobjects',
    // Where it pushes is on the card (`serversOf` in project-folder.ts).
    remote: 'pushdefault',
    rerere: 'autoupdate enabled',
    // Git takes these from the user and from its own words alone.
    safe: 'barerepository directory',
    stash: 'showincludeuntracked showpatch showstat',
    status:
      'aheadbehind branch displaycommentprefix relativepaths renamelimit renames short showstash showuntrackedfiles',
    submodule: 'active alternateerrorstrategy alternatelocation fetchjobs propagatebranches recurse',
    tag: 'forcesignannotated gpgsign sort',
    transfer: 'fsckobjects unpacklimit',
    user: 'email name signingkey useconfigonly',
    worktree: 'guessremote userelativepaths',
  }).flatMap(([section, names]) => names.split(/\s+/).map((name) => `${section}.${name}`)),
)

/** What only shows something, or what git never reads itself: whole sections of settings. */
const SECTIONS = /^(advice|alias|color|column|gitbutler|gitflow|gitk|gitlens|graphite|gui)\./

/** The settings of one branch, server, submodule or driver, by the section and the name without what is between them. */
const EACH: Record<string, RegExp> = {
  // Programs add their own here, like editors. Git reads some, of which only the options of a merge can start something.
  branch: /^(?!mergeoptions$)/,
  credential: /^(provider|usehttppath|username)$/,
  diff: /^(algorithm|binary|cachetextconv|funcname|wordregex|xfuncname)$/,
  gpg: /^(allowedsignersfile|revocationfile)$/,
  lfs: /^(access|locksverify)$/,
  maintenance: /^(enabled|schedule)$/,
  merge: /^(name|recursive)$/,
  remote:
    /^(fetch|followremotehead|gh-resolved|mirror|partialclonefilter|promisor|prune|prunetags|push|skipdefaultupdate|skipfetchall|tagopt)$/,
  submodule: /^(active|branch|fetchrecursesubmodules|ignore|shallow)$/,
}

/** ssh with a key that is named, and nothing that could start another program, like a ProxyCommand. */
const SSH =
  /^ssh(?: +(?:-i +(?:"[^"$`\\]+"|'[^']+'|[\w@%+=:,./~-]+)|-F +(?:\/dev\/null|none)|-p +\d+|-o +"?(?:IdentitiesOnly[ =](?:yes|no)|IdentityFile[ =][\w@%+:,./~-]+)"?|-[46aCTq]+))*$/i
/** The stores of sign-ins that come with git and the systems. */
const HELPER = /^(?:cache(?: --timeout[ =]\d+)?|libsecret|manager|manager-core|osxkeychain|wincred)?$/
/** What git-lfs sets in a repository itself, the one filter that comes with a program that the user installed. */
const LFS = /^git-lfs (?:clean|smudge)(?: --skip)? -- %f$|^git-lfs filter-process(?: --skip)?$/
/** An address like `ext::sh …` or `hg::…`, for which git starts another program. */
const STARTS_HELPER = /^[a-z0-9][a-z0-9+.-]*::/i

/** The settings whose value decides. The key as git writes it: small, but for what is between its first and last dot. */
function isHarmlessValue(section: string, between: string | null, name: string, value: string): boolean {
  // On the card each address is a line of its own.
  const isAddress = !STARTS_HELPER.test(value) && !value.startsWith('-') && !/\p{Cc}/u.test(value)
  if (between === null) {
    if (section === 'core' && name === 'fsmonitor') return /^(true|false|yes|no|on|off|1|0|)$/i.test(value)
    if (section === 'core' && name === 'sshcommand') return SSH.test(value)
    // Only how it keeps its branches. With a path behind it, `files://…`, they are those of another repository.
    if (section === 'extensions' && name === 'refstorage') return /^(files|reftable)$/i.test(value)
    return section === 'credential' && name === 'helper' && HELPER.test(value)
  }
  if (section === 'credential' && name === 'helper') return HELPER.test(value)
  if (section === 'filter' && between === 'lfs')
    return name === 'required' || (/^(clean|smudge|process)$/.test(name) && LFS.test(value))
  // The one driver that many use to keep their own side: it does nothing.
  if (section === 'merge' && name === 'driver') return value === 'true'
  if (section === 'remote' && (name === 'url' || name === 'pushurl')) return isAddress
  if (section === 'submodule' && name === 'url') return isAddress
  if (section === 'submodule' && name === 'update') return /^(checkout|rebase|merge|none)$/.test(value)
  return false
}

/** Whether a setting of a repository, as `git config --list` writes it, can neither start a program nor send a sign-in on. */
export function isHarmless(key: string, value: string): boolean {
  // The name of a server is told from its address by one of these.
  if (/\p{Cc}/u.test(key)) return false
  const [first, last] = [key.indexOf('.'), key.lastIndexOf('.')]
  if (first <= 0) return false
  const [section, name] = [key.slice(0, first).toLowerCase(), key.slice(last + 1).toLowerCase()]
  if (SECTIONS.test(`${section}.`)) return true
  const between = first === last ? null : key.slice(first + 1, last)
  if (between === null ? PLAIN.has(`${section}.${name}`) : EACH[section]?.test(name)) return true
  return isHarmlessValue(section, between, name, value)
}

/** Whether all own settings of a repository are harmless, from `git config --list --show-scope --includes -z`. */
export function areHarmless(listed: string): boolean {
  // Each setting is its scope, then its name, and its value on the next line. Without a value it means yes.
  const words = listed.split('\0')
  for (let at = 0; at + 1 < words.length; at += 2) {
    // Not those of the user, which they set up for all their work.
    if (words[at] !== 'local' && words[at] !== 'worktree') continue
    const setting = words[at + 1] ?? ''
    const end = setting.indexOf('\n')
    const [key, value] = end < 0 ? [setting, 'true'] : [setting.slice(0, end), setting.slice(end + 1)]
    if (!isHarmless(key, value)) return false
  }
  return true
}
