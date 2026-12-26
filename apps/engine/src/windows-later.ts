// What starts later by itself on Windows, outside the data guard, by what a command keeps for it: the profile that
// PowerShell runs when it starts, the folder Startup, the keys of the registry that start a program, like Run, and
// services. Only words are read here, nothing of the computer: `policy.ts` places and judges what this finds.

/** The languages of a command line, as `policy.ts` names them. */
type Language = 'sh' | 'powershell' | 'cmd'

/**
 * What a call writes to a file: a text of its own words, `null` where Vecdo cannot tell it, what the call prints or
 * gets as its input, or the text of another file.
 */
export type Written = string | null | { from: 'prints' } | { from: 'input' } | { from: 'file'; file: string }

/** What a call keeps for later: a command line, `null` where Vecdo cannot tell it, or a file that starts by its place. */
export type Kept = { line: string | null } | { file: string; text: Written }

/** Words that name none of these, so that most calls end at one look. */
const MAY_KEEP =
  /profile|start ?menu|\bstart-?up\b|\.(?:zsh|zlog|bash|k?shrc|mkshrc|t?cshrc|fish|log(?:in|out)\b)|currentversion|winlogon|command processor|\\(services|environment|shell|shellex|session manager|installed components)\b|server32|execution options|processexit|binpath|command=|notifycmdline|\.reg\b|getfolderpath/i
const ALWAYS =
  /^(new-service|nssm|register-scheduledjob|reg|((set|new|copy|move|rename)-itemproperty)|sp|cpp|mp|rnp|(set|new)-item|si|ni)$/

/** A word that is the profile of PowerShell by its variable, like $PROFILE or $($PROFILE.CurrentUserAllHosts). */
const PROFILE_WORD =
  /^(?:\$(?:global:)?PROFILE|\$\{(?:global:)?PROFILE\}|\$\(\$\{?(?:global:)?PROFILE\}?(?:\.\w+)?\))$/i
/** The names of its files, and the folders where PowerShell looks for them. */
const PROFILE_NAME = /(?:^|[\\/])(?:microsoft\.[\w-]+_)?profile\.ps1$/i
const PROFILE_FOLDER =
  /(?:^|[\\/])(?:windows)?powershell(?:[\\/](?:v1\.0|\d+(?:-preview)?))?[\\/][^\\/]+$|\$\{?(?:global:)?(?:PROFILE|PSHOME)\b/i
/** The folder whose files Windows opens when the user signs in. */
const STARTUP_FOLDER = /[\\/]start menu[\\/]programs[\\/]start-?up(?=[\\/]|$)|\bshell:(?:common )?startup\b/i

/**
 * How what a word names starts by itself: as PowerShell for a profile, and in the folder Startup by its ending, with
 * `null` for what Vecdo does not read, like a shortcut or a program. `undefined` for any other word.
 */
export function startsByPlace(word: string): Language | null | undefined {
  if (PROFILE_WORD.test(word) || (PROFILE_NAME.test(word) && PROFILE_FOLDER.test(word))) return 'powershell'
  if (!STARTUP_FOLDER.test(word)) return undefined
  if (/\.(cmd|bat)$/i.test(word)) return 'cmd'
  if (/\.ps1$/i.test(word)) return 'powershell'
  return /\.sh$/i.test(word) ? 'sh' : null
}

/**
 * The same for a name alone in a folder that Vecdo cannot tell, by what the line says of these places anywhere, like cd
 * (Split-Path $PROFILE) before Add-Content profile.ps1.
 */
export function startsSomewhere(name: string, line: string): Language | null | undefined {
  if (PROFILE_NAME.test(name)) return 'powershell'
  if (/^(?:.*[\\/])?start-?up[\\/][^\\/]+$/i.test(name))
    return startsByPlace(`\\Start Menu\\Programs\\${name.replace(/^.*[\\/](?=start-?up[\\/])/i, '')}`)
  return /[\\/]start menu[\\/]programs[\\/]start-?up\b|\bshell:(?:common )?startup\b|GetFolderPath\(\s*['"]?(?:(?:Common)?Startup|7|24)\b/i.test(
    line,
  )
    ? startsByPlace(`\\Start Menu\\Programs\\Startup\\${name}`)
    : undefined
}

/**
 * The keys of the registry whose values Windows starts, each with the names of the values where only some do. `loads`:
 * a library or a list of programs, which is no command line that Vecdo reads. `ends`: the last name of such a key, by
 * which one counts whose beginning Vecdo cannot tell; without it any may be one.
 */
const STARTING_KEYS: { key: RegExp; ends?: RegExp; name?: RegExp; loads?: true }[] = [
  {
    key: /\\(?:currentversion|explorer)\\run(?:once|onceex|services|servicesonce)?(?:\\|$)/i,
    ends: /^run(?:once|onceex|services|servicesonce)?$/i,
  },
  { key: /\\command processor$/i, ends: /^command processor$/i, name: /^autorun$/i },
  {
    key: /\\winlogon(?:\\|$)/i,
    ends: /^winlogon$/i,
    name: /^(?:shell|userinit|taskman|vmapplet|appsetup|dllname)$/i,
    loads: true,
  },
  { key: /\\windows nt\\currentversion\\windows$/i, ends: /^windows$/i, name: /^(?:load|run)$/i },
  { key: /\\windows nt\\currentversion\\windows$/i, ends: /^windows$/i, name: /^appinit_dlls$/i, loads: true },
  { key: /\\image file execution options\\/i, name: /^(?:debugger|verifierdlls)$/i },
  { key: /\\silentprocessexit\\/i, name: /^monitorprocess$/i },
  { key: /\\services\\[^\\]+(?:\\parameters)?$/i, name: /^(?:imagepath|application|appparameters)$/i },
  { key: /\\services\\[^\\]+(?:\\parameters)?$/i, name: /^servicedll$/i, loads: true },
  { key: /\\active setup\\installed components\\/i, name: /^stubpath$/i },
  { key: /(?:^|\\)environment$/i, ends: /^environment$/i, name: /^userinitmprlogonscript$/i },
  {
    key: /\\explorer\\(?:user )?shell folders$/i,
    ends: /shell folders$/i,
    name: /^(?:common )?startup$/i,
    loads: true,
  },
  {
    key: /\\session manager$/i,
    ends: /^session manager$/i,
    name: /^(?:bootexecute|setupexecute|execute)$/i,
    loads: true,
  },
  // What Windows runs when the user opens a file or an address, and what a program asks for by its class.
  { key: /\\shell\\[^\\]+\\command$/i, ends: /^command$/i },
  { key: /\\localserver32$/i, ends: /^localserver32$/i },
  { key: /\\inprocserver32$/i, ends: /^inprocserver32$/i, loads: true },
]
/** The same keys in the text of a file of the registry, whose \ stand alone in the names of its keys. */
const STARTING_FILE =
  /\\run(?:once\w*|services\w*)?\]|\\(?:command processor|winlogon|localserver32|inprocserver32|command|windows|session manager)\]|\\(?:image file execution options|silentprocessexit|services|active setup)\\|userinitmprlogonscript|shell folders\]/i

/** Whether the text of a file of the registry, like x.reg of reg import, writes one of these keys. */
export function registersStart(text: string): boolean {
  // Regedit writes them in UTF-16.
  return STARTING_FILE.test(text.replaceAll('\0', ''))
}

/** What Set-ItemProperty sets of a file. */
const OF_FILES = /^(?:isreadonly|attributes|(?:creation|lastaccess|lastwrite)time(?:utc)?)$/i

/** What a value of the registry starts, `undefined` when it starts nothing. */
function ofKey(key: string, name: string | undefined, value: string | undefined): Kept | undefined {
  // A key alone, or an empty value, starts nothing, nor does yes or no, like for IsReadOnly of a file.
  if (value === undefined || /^\s*(?:\$(?:true|false|null))?\s*$/i.test(value)) return undefined
  // HKCU:Run, without a \, is one where that drive is, which an earlier line may have changed.
  const parts: string[] = []
  for (const part of key.replace(/^hk\w+:(?=[^\\/])/i, '$$\\').split(/[\\/]+/)) {
    if (part === '..' && parts.length > 1) parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  const own = parts.join('\\')
  // One whose beginning Vecdo cannot tell counts as any that ends so, but for what only files have.
  const [unknown, last = ''] = [/[$%*?[]/.test(own), parts.at(-1)]
  if (unknown && OF_FILES.test(name ?? '')) return undefined
  const ends = (pattern: RegExp | undefined) => !pattern || /[$%*?[]/.test(last) || pattern.test(last)
  const found = STARTING_KEYS.find(
    (each) =>
      (each.key.test(own) || (unknown && ends(each.ends))) &&
      (!each.name || (name !== undefined && (/[$%]/.test(name) || each.name.test(name)))),
  )
  if (!found) return undefined
  return { line: found.loads ? null : value }
}

/** The parameters with a value of the cmdlets that this reads. */
const VALUED =
  'path literalpath lp pspath filepath destination value name newname itemtype type target inputobject encoding width filter include exclude credential stream outfile source propertytype variable delimiter binarypathname displayname description startuptype dependson uri method headers body useragent'.split(
    ' ',
  )
/** Those that stand alone, which begin like one of these, like -Force beside -Filter. */
const ALONE = 'force recurse passthru whatif confirm nonewline append noclobber verbose debug asbytestream'.split(' ')

/** The values of the parameters of a cmdlet, by any start of their names, and the words that stand by their places. */
function taken(args: readonly string[]): { named: Map<string, string>; places: string[] } {
  const named = new Map<string, string>()
  const places: string[] = []
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    const found = /^-([a-z]\w*)(?::(.+))?$/is.exec(word)
    if (!found) {
      places.push(word)
      continue
    }
    const option = found[1]?.toLowerCase() ?? ''
    const alone = !VALUED.includes(option) && ALONE.some((each) => each.startsWith(option))
    const name = alone
      ? undefined
      : (VALUED.find((each) => each === option) ?? VALUED.find((each) => each.startsWith(option)))
    if (name === undefined) continue
    const value = found[2] ?? args[++n]
    if (value !== undefined) named.set(name, value)
  }
  return { named, places }
}

const PATHS = ['path', 'literalpath', 'lp', 'pspath', 'filepath']
const fileOf = (path: string) =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .at(-1) ?? ''
const inFolder = (folder: string, name: string) => `${folder.replace(/[\\/]+$/, '')}\\${name}`

const COPIES = /^(copy-item|cpi|copy|cp|move-item|mi|move|mv|ln|install|xcopy|gcp|gmv|gln|ginstall)$/
const RENAMES = /^(rename-item|rni|ren|rename)$/
/** Programs that only read the files that they name, open them for the user, run them, or remove them. */
const WRITES_NONE =
  /^((get|test|select|measure|split|join|resolve|convert|convertto|convertfrom|compare|format|import|read|show|sort|group|where|foreach|write|remove|clear|enter|push|pop)-[\w-]+|out-(null|host|string|default|gridview|printer)|set-(variable|location|acl|itemproperty|psreadlineoption)|unblock-file|gc|gi|gci|gp|sls|sl|sv|sp|ls|dir|type|cat|bat|more|less|head|tail|wc|grep|rg|find|findstr|fc|diff|cmp|stat|file|test|\[|\[\[|echo|printf|write|touch|chmod|attrib|icacls|cd|pushd|popd|mkdir|md|ri|rm|rmdir|rd|del|erase|unlink|trash|notepad|notepad\+\+|code|code-insiders|cursor|windsurf|subl|vim|nvim|nano|powershell_ise|ise|explorer|invoke-item|ii|start|start-process|saps|open|\.|source|powershell|pwsh|bash|sh|if|exit|export|alias)$/

/** The value after a word of reg, sc and the like, whose options begin with / or -, in any case. */
function after(args: readonly string[], option: RegExp): string | undefined {
  const at = args.findIndex((arg) => option.test(arg))
  return at < 0 ? undefined : args[at + 1]
}

/** What a call writes to files that it names in its words, without those of its redirects. */
function filesOf(program: string, args: readonly string[], language: Language): { file: string; text: Written }[] {
  const input: Written = { from: 'input' }
  if (language === 'powershell' || /-/.test(program)) {
    const { named, places } = taken(args)
    const path = PATHS.flatMap((each) => named.get(each) ?? [])[0]
    const [first, ...rest] = path === undefined ? places : [path, ...places]
    if (/^(set-content|add-content|ac|sc)$/.test(program)) {
      // A list of texts, like 'a', 'b', of which each is a line.
      const texts = [...[named.get('value')].flatMap((each) => each ?? []), ...rest]
      return first === undefined ? [] : [{ file: first, text: texts.length > 0 ? texts.join('\n') : input }]
    }
    if (/^(out-file|tee-object|tee)$/.test(program))
      return first === undefined ? [] : [{ file: first, text: named.get('inputobject') ?? input }]
    if (program === 'new-item' || program === 'ni') {
      const name = named.get('name')
      const file = first !== undefined && name !== undefined ? inFolder(first, name) : (first ?? name)
      const type = named.get('itemtype') ?? named.get('type') ?? 'file'
      if (file === undefined || /^d/i.test(type)) return []
      return [{ file, text: /^f/i.test(type) && !named.has('target') ? (named.get('value') ?? '') : null }]
    }
    if (COPIES.test(program) || RENAMES.test(program)) {
      const to = named.get('destination') ?? named.get('newname') ?? rest.at(-1)
      const from = [first, ...(named.has('destination') || named.has('newname') ? rest : rest.slice(0, -1))]
      return copied(
        from.flatMap((each) => each ?? []),
        to,
        RENAMES.test(program),
      )
    }
  } else if (COPIES.test(program) || RENAMES.test(program)) {
    const words = args.filter((arg) => !(language === 'cmd' ? /^\/[-a-z]/i : /^-/).test(arg))
    return copied(words.slice(0, -1), words.at(-1), RENAMES.test(program))
  } else if (program === 'tee') return args.filter((arg) => !arg.startsWith('-')).map((file) => ({ file, text: input }))
  if (WRITES_NONE.test(program)) return []
  // Any other program that names one may write it, like curl.exe -o, also in a word with its option.
  return args.flatMap((arg) =>
    [arg, /^--?[\w-]+[=:](.+)$/s.exec(arg)?.[1], /^-\w(.+)$/s.exec(arg)?.[1]].flatMap((file) =>
      file === undefined ? [] : [{ file, text: null }],
    ),
  )
}

/** What a copy writes: the file that it names, or one of that name in the folder that it names. */
function copied(from: string[], to: string | undefined, renames: boolean): { file: string; text: Written }[] {
  if (to === undefined) return []
  if (renames) {
    const [file = ''] = from
    return [{ file: file.replace(/[^\\/]*$/, () => fileOf(to)), text: { from: 'file', file } }]
  }
  return from.flatMap((file) => {
    const text: Written = { from: 'file', file }
    const inside = { file: inFolder(to, fileOf(file)), text }
    // The folder itself, also with a \ at its end, is no file.
    return /[\\/]$/.test(to) || /[\\/]start-?up$/i.test(to) ? [inside] : [{ file: to, text }, inside]
  })
}

/**
 * What a call keeps for later on Windows. Of files all that it writes, and `startsByPlace` says which of them start.
 * `program` is its name in small letters, and `outputs` are the files of its redirects.
 */
export function keptForLater(
  program: string,
  args: readonly string[],
  outputs: readonly string[],
  language: Language,
  where = '',
): Kept[] {
  if (!ALWAYS.test(program) && ![where, ...args, ...outputs].some((word) => MAY_KEEP.test(word))) return []
  const kept: Kept[] = outputs.map((file) => ({ file, text: { from: 'prints' } }))
  const add = (one: Kept | undefined) => {
    if (one) kept.push(one)
  }
  // Services. In Windows PowerShell sc is also Set-Content.
  const verb = args.find((arg) => !arg.startsWith('\\\\'))?.toLowerCase() ?? ''
  if (program === 'sc' && /^(create|config|failure)$/.test(verb)) {
    for (const [n, arg] of args.entries()) {
      const found = /^(?:binpath|command)=(.*)$/is.exec(arg)
      if (found) add({ line: found[1] || (args[n + 1] ?? null) })
    }
    return kept
  }
  if (program === 'new-service') {
    const { named, places } = taken(args)
    const line = named.get('binarypathname') ?? places[named.has('name') ? 0 : 1]
    return [...kept, { line: line ?? null }]
  }
  if (program === 'nssm') {
    if (verb === 'install') return [...kept, { line: args.length > 2 ? args.slice(2).join(' ') : null }]
    if (verb === 'set' && /^(application|appparameters)$/i.test(args[2] ?? ''))
      return [...kept, { line: args.slice(3).join(' ') || null }]
    return kept
  }
  if (program === 'register-scheduledjob') return [...kept, { line: null }]
  if (program === 'bitsadmin' && args.some((arg) => /^\/setnotifycmdline$/i.test(arg))) return [...kept, { line: null }]
  // The registry. Git Bash writes //v for /v.
  if (program === 'reg') {
    if (verb === 'add') {
      add(ofKey(args[1] ?? '', after(args, /^\/{1,2}v$/i), after(args, /^\/{1,2}d$/i)))
      return kept
    }
    if (verb === 'copy') add(ofKey(args[2] ?? '', '$', '$'))
    if (verb === 'import' || verb === 'restore' || verb === 'load')
      for (const file of args.slice(1).filter((arg) => /\.\w+$/.test(arg)))
        kept.push({ file: `${REGISTERED}${file}`, text: { from: 'file', file } })
    return kept
  }
  if (program === 'regedit') {
    for (const file of args.filter((arg) => !arg.startsWith('/')))
      kept.push({ file: `${REGISTERED}${file}`, text: { from: 'file', file } })
    return kept
  }
  const { named, places } = taken(args)
  const path = PATHS.flatMap((each) => named.get(each) ?? [])[0]
  const [first = '', ...rest] = path === undefined ? places : [path, ...places]
  // Only a key has values, so one by a name alone is in a place that an earlier line may have gone to.
  const key = /^(?:\w+:|[\\/~$%`]|.*::)/.test(first) ? first : `$\\${first}`
  if (/^(set-itemproperty|sp|new-itemproperty)$/.test(program)) {
    const name = named.get('name') ?? rest.shift()
    // A value that is not there is none of a key that only is made, and what nobody can tell otherwise.
    add(ofKey(key, name, named.get('value') ?? rest[0]))
    return kept
  }
  if (/^(copy|move)-itemproperty$|^(cpp|mp)$/.test(program)) {
    add(ofKey(named.get('destination') ?? rest[0] ?? '', named.get('name') ?? rest[1] ?? '$', '$'))
    return kept
  }
  if (/^(rename-itemproperty|rnp)$/.test(program)) {
    add(ofKey(key, named.get('newname') ?? rest.at(-1), '$'))
    return kept
  }
  // The value of a key without a name.
  if (/^(set-item|si|new-item|ni)$/.test(program)) {
    const [makes, child, text] = [/^n/.test(program), named.get('name'), named.get('value')]
    const whole = child !== undefined && makes ? inFolder(key, child) : key
    if (/^(?:.*\\)?registry::|^hk\w+:/i.test(key)) {
      add(ofKey(whole, '', text ?? (makes ? undefined : rest[0])))
      return kept
    }
    // One that Vecdo cannot tell. Set-Item writes no file, and what New-Item writes is one by its type or a longer text.
    const file = makes && (named.has('itemtype') || named.has('type') || /[\n$%`]/.test(text ?? ''))
    if (key.startsWith('$') && !file) add(ofKey(whole, '', text ?? (makes ? undefined : rest[0])))
  }
  return [...kept, ...filesOf(program, args, language)]
}

/** The start of the name of a file whose text goes into the registry, which `registersStart` reads. */
export const REGISTERED = 'registry::'
