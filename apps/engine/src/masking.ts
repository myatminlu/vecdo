// Passwords and keys that users paste into messages, like a login for testing. The agent of the task still gets the
// message as it is, since the user wrote it for that agent. The notes that other agents and reviewers read, and what
// they find in the history, have them hidden. The notes are long, so no pattern may start again inside a long word,
// nor look further than a secret can be long: that would take time that grows with the square of its length.

import { KEY_SHAPES } from '@vecdo/protocol'

/** What a hidden secret was, in the words that replace it. */
export type SecretKind = 'password' | 'key'

/** How a hidden secret begins, so that it is not hidden twice. */
const HIDDEN = '[hidden'

/** Hidden as a whole wherever they appear: keys and tokens with a known format, one list with the chat's. */
const KEYS = KEY_SHAPES.map(({ find }) => find)

/** A value in quotes, or up to the next space or comma, or the \n of a text in JSON. */
const VALUE = String.raw`("[^"\n]{4,1024}"|'[^'\n]{4,1024}'|(?:[^\s"',;\\]|\\(?![nrt])){4,1024})`
/** What comes between a name and its value: "password: x", "password := x" of Go, "password is x", "password က x". */
const BETWEEN = String.raw`["']?\s*(?::=|[:=]|=>|->|\bis\b|\bwas\b|\bto\b|ကို|က)?\s*`
/** A value given to a command: in quotes, or a word that is not the next flag. */
const ARGUMENT = String.raw`("[^"\n]{1,256}"|'[^'\n]{1,256}'|[^\s"'-][^\s"']{0,255})`
/** The arguments of a command before one of its flags, within the command. */
const ARGUMENTS = String.raw`(?:\s+[^\s|;&,]{1,200}){0,12}?`
const PASSWORD_NAME = '(?:PASSWORD|PASSWD|PASSPHRASE|_PWD|_PASS)'
/**
 * The name of a password in an .env file: PASSWORD, DB_PASSWORD or MYSQL_PWD, and with more after it, DB_PASSWORD_PROD.
 * Not what only starts with it and says something about passwords, like PASSWORD_HASH_ROUNDS.
 */
const ENV_PASSWORD = `(?:(?:[A-Z][A-Z0-9_]{0,60})?${PASSWORD_NAME}|[A-Z][A-Z0-9_]{0,60}${PASSWORD_NAME}[A-Z0-9_]{1,40})`
/** What its line starts with: also export, the set of cmd.exe, the ENV of a Dockerfile or the "- " of a list of Compose. */
const ENV_START = String.raw`[ \t]{0,40}(?:(?:export|set|SET|ENV)[ \t]{1,8}|-[ \t]{1,8})?`
/**
 * Such a name up to its value: with =, or the ": " of a map. With spaces around the = as in an INI file, "DB_PASSWORD =
 * pa,ss", only a name that ends like a password: MAX_PASSWORD_AGE_DAYS = 365 is a constant of code.
 */
const ENV_NAMED = String.raw`(?:${ENV_PASSWORD}(?:=|:[ \t]{1,8})|(?:[A-Z][A-Z0-9_]{0,60})?${PASSWORD_NAME}(?:[ \t]{1,4}=[ \t]{0,4}|=[ \t]{1,4}))`
/** What is set instead of a password. */
const NOT_SET = '(?:true|false|yes|no|on|off|null|none)'
/**
 * The name of a password in small letters, with a _ before its last word: db_password, mysql_root_password or the
 * _password of an object. It starts where a word starts, so that a long word is looked at once. Not password_hash, which
 * says something about passwords.
 */
const SMALL_PASSWORD = String.raw`(?<![A-Za-z0-9_])(?:_{1,2}|_{0,2}[a-z][a-z0-9_]{0,60}?_)(?:password|passwd|passphrase|passcode)\b`
/** What stands before it in its line: the object or the section of "config.db_password=…" or "app-db_password=…". */
const SMALL_OWNER = String.raw`(?:[A-Za-z_][\w.-]{0,60}[.-])?`
/** A : or = that says a value follows, also := and =>. Not the == of a comparison, nor the :: of a path of code. */
const SETS = '(?::=|=>|:(?!:)|=(?!=))'

/** The name of a password itself, like password, key_password or self.db_pass: what code hands on, not what it is. */
const PASSWORD_VARIABLE =
  /^(?:[A-Za-z_$][\w$]*\.)*(?:[a-z_][a-z0-9_]*_)?(?:password|passwd|passphrase|passcode|pass|pwd)$/
/** An element of a map or a list, like params[:password] or settings.DATABASES["default"]["PASSWORD"]. */
const ELEMENT = /^[A-Za-z_$][\w.$]*(?:\[(?:"[^"\n]*"|'[^'\n]*'|:?[\w-]+)\])+$/

/**
 * Whether what stands after a name in small letters is code that hands a password on, and not one: "self.key_password
 * = key_password", "key_password=key_password," among the arguments of a call, an element as in "new_password =
 * params[:password]", the None of "tls_password=None):", the type of "user_password: bool = True", the command of a
 * shell in backticks, and the tag of YAML before where the value is, as in "mqtt_password: !secret mqtt_password".
 * Neither is the word that begins what a text says about it, ":param db_password: Password of the database". A text in
 * quotes is a value.
 */
function handsOn(value: string, after: string): boolean {
  if (/^["']/.test(value)) return false
  const bare = value.replace(/[),;:]+$/, '')
  return (
    PASSWORD_VARIABLE.test(bare) ||
    ELEMENT.test(bare) ||
    PLACEHOLDER.test(bare) ||
    value.startsWith('`') ||
    /^[ \t]=/.test(after) ||
    (/^[A-Za-z_$][\w.$]*\[$/.test(value) && /^["']/.test(after)) ||
    (/^![A-Za-z][\w:-]*$/.test(value) && /^ [A-Za-z|>"']/.test(after)) ||
    (/^(?:Password|Passphrase|Passcode)$/.test(value) && /^ [a-z]/.test(after))
  )
}

interface Named {
  kind: SecretKind
  /** The first group stays, the second is the secret. */
  find: RegExp
  /** Whatever the value is, since the place says it is secret. */
  always?: boolean
  /** Whatever the value is after a colon or an equals sign, like "password: sunshine". */
  named?: boolean
  /** Only a value with a letter and a digit, where a plain word is likely. */
  strict?: boolean
  /** Decides by itself whether the value is secret, where the place alone does not say it. */
  check?: (value: string, before: string) => boolean
  /** Never a secret where this says so, whatever the rest says. `after`: the two letters that follow the value. */
  unless?: (value: string, after: string) => boolean
}

/** Hidden after what names them. Never a value that only stands for one, like ${TOKEN} or <your password>. */
const NAMED: Named[] = [
  { kind: 'key', find: /(\b(?:Bearer|Basic)(?:\s+|%20))([A-Za-z0-9._~+/=-]{16,4096})/g, always: true },
  // "bearer …" in any case, like in a log: only a value with a letter and a digit. Not "basic", which is a word.
  { kind: 'key', find: /(\bbearer(?:\s+|%20))([A-Za-z0-9._~+/=-]{16,4096})/gi, strict: true },
  // The header in any case after its scheme, like "authorization: bearer …" or "Authorization: token …".
  {
    kind: 'key',
    find: /(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic|token|digest|bot|negotiate|ntlm)\s+)([A-Za-z0-9._~+/=-]{8,4096})/gi,
    always: true,
  },
  // After a header named like a token, like X-Token: Bearer …, also a shorter one, when it has a digit or is long: not
  // the word of "oauth: token received from the server".
  {
    kind: 'key',
    find: /((?<![\w-])[\w-]{0,40}(?:token|auth)\b["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)([A-Za-z0-9._~+/=-]{8,4096})/gi,
    check: (value) => /\d/.test(value) || value.length >= 16,
  },
  // Without a scheme only a value with a letter and a digit: authorization = req.headers.authorization is code.
  { kind: 'key', find: /(\bauthorization["']?\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{12,4096})/gi, strict: true },
  // Cookies, which sign in like a password: "Cookie: session=…; id=…" and "Set-Cookie: id=…". Not "SameSite=Lax", nor
  // "name=value" of a sentence about cookies.
  {
    kind: 'key',
    find: /(\b(?:set-)?cookie["']?\s*:\s*["']?)((?!(?:SameSite|Path|Domain|Expires|Max-Age|Secure|HttpOnly|Partitioned|Priority)\b)[^\s"'=;:\\]{1,128}=[^\s"'\\;]{1,4096}(?:;\s?[^\s"'=;:\\]{1,128}=[^\s"'\\;]{0,4096}){0,50})/gi,
    check: (value) => value.split(';').some((pair) => looksSecret(pair.slice(pair.indexOf('=') + 1), false)),
  },
  // curl --cookie with cookies, not with the file that holds them.
  {
    kind: 'key',
    find: /((?<![\w-])--cookie(?:=|\s+))("[^"\n]{0,4096}=[^"\n]{0,4096}"|'[^'\n]{0,4096}=[^'\n]{0,4096}'|[^\s"'=]{1,128}=[^\s"']{0,4096})/g,
    always: true,
  },
  // A secret in a link, like ?access_token=…, #access_token=…, &sig=… or one of a presigned link of AWS or Google.
  {
    kind: 'key',
    find: /([?&#](?:access_token|refresh_token|id_token|token|client_secret|api_key|apikey|secret|password|passwd|sig|signature|x-amz-security-token|x-amz-signature|x-goog-signature|x-goog-credential)=)([^&#\s"'\\`)]{4,4096})/gi,
    always: true,
  },
  // The password in a link like postgres://user:password@host, also without a user, like redis://:password@host.
  {
    kind: 'password',
    find: /((?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]{0,256}:)([^\s@/]{1,256})(?=@)/gi,
    always: true,
  },
  // Given to a command: --password=… whatever it is, --token … only what looks like one, as in "run it with --token and
  // the CLI asks". Not --secret, which names a secret, like docker build --secret id=….
  {
    kind: 'password',
    find: /((?<![\w-])--(?:password|passwd|pass|token|api-key|apikey|client-secret|auth-token|access-token)=)("[^"\n]{1,1024}"|'[^'\n]{1,1024}'|[^\s"']{1,1024})/gi,
    always: true,
  },
  {
    kind: 'password',
    find: new RegExp(
      String.raw`((?<![\w-])--(?:password|passwd|pass|token|api-key|apikey|client-secret|auth-token|access-token)\s+)${ARGUMENT}`,
      'gi',
    ),
  },
  // curl -u name:password. Not -u 1000:1000 or -u node:node of a user and its group.
  {
    kind: 'password',
    find: /((?<![\w-])(?:-u|--user)(?:=|\s+)["']?[^\s:"'@/]{1,64}:)([^\s"'@]{1,256})/g,
    check: (value, before) => value !== /([^\s:"'@/]+):$/.exec(before)?.[1] && looksSecret(value, true),
  },
  // mysql -pPassword, within the command: not "mysql, then cp -pr …".
  {
    kind: 'password',
    find: new RegExp(
      String.raw`(\b(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)${ARGUMENTS}\s+-p)([^\s"'-][^\s"']{0,255})`,
      'g',
    ),
    always: true,
  },
  // Other commands with a password among their arguments: sshpass -p, docker or az login -p, redis-cli -a, sqlcmd -P,
  // openssl -passin pass:…, and ConvertTo-SecureString "…" of PowerShell.
  { kind: 'password', find: new RegExp(String.raw`(\bsshpass\s+-p\s*)${ARGUMENT}`, 'g'), always: true },
  { kind: 'password', find: new RegExp(String.raw`(\blogin\b${ARGUMENTS}\s+-p\s+)${ARGUMENT}`, 'g') },
  { kind: 'password', find: new RegExp(String.raw`(\bredis-cli\b${ARGUMENTS}\s+-a\s+)${ARGUMENT}`, 'g'), always: true },
  { kind: 'password', find: new RegExp(String.raw`(\bsqlcmd\b${ARGUMENTS}\s+-P\s*)${ARGUMENT}`, 'g'), always: true },
  { kind: 'password', find: /(-pass(?:in|out)\s+pass:)([^\s"']{1,256})/g, always: true },
  {
    kind: 'password',
    find: /(\bConvertTo-SecureString\s+(?:-String\s+)?)("[^"\n]{1,256}"|'[^'\n]{1,256}')/gi,
    always: true,
  },
  // The password of a connection string, like ;PWD=…; of ODBC. Not PWD=/home/me, the folder of a shell.
  {
    kind: 'password',
    find: /((?:^|[;\s"'{])PWD\s*=\s*)(?![/~]|[A-Za-z]:[\\/])([^;"'\s}]{1,256})/gim,
    always: true,
  },
  // Not pwd, the shell command.
  {
    kind: 'password',
    find: new RegExp(`((?:\\b(?:password|passwd|passcode)\\b|စကားဝှက်|လျှို့ဝှက်နံပါတ်|ပတ်စ်ဝဒ်)${BETWEEN})${VALUE}`, 'giu'),
    named: true,
  },
  {
    kind: 'key',
    find: new RegExp(
      `((?<!--)\\b(?:secret|token|api[ _-]?key|access[ _-]?key|client[ _-]?secret|private[ _-]?key|auth[ _-]?token)\\b["']?\\s*(?::=|[:=]|=>|->|\\bis\\b)\\s*)${VALUE}`,
      'giu',
    ),
    // Not a flag like --secret=db-password, which names a secret; --token=… is hidden above.
    named: true,
  },
  // A password of an .env file up to a space, also with a comma or a semicolon in it: DB_PASSWORD=pa,ss;word. Also
  // after export, the set of cmd.exe, the ENV of a Dockerfile or the "- " of a list of Compose, as "DB_PASSWORD: pa,ss"
  // of its map, and as "DB_PASSWORD = pa,ss" of an INI file.
  {
    kind: 'password',
    find: new RegExp(
      String.raw`(^${ENV_START}${ENV_NAMED})(?!${NOT_SET}(?:\s|$))("[^"\n]{1,1024}"|'[^'\n]{1,1024}'|\S{3,1024})`,
      'gm',
    ),
    always: true,
  },
  // The same after the \n of a text in JSON, up to the end of that text.
  {
    kind: 'password',
    find: new RegExp(
      String.raw`((?<=\\[nrt])${ENV_START}${ENV_NAMED})(?!${NOT_SET}(?:[\s"'\\]|$))((?:[^\s"'\\]|\\(?![nrt"'])){3,1024})`,
      'g',
    ),
    always: true,
  },
  // And within quotes, up to the closing one: "DB_PASSWORD=pa,ss;word" in the Env of docker inspect.
  {
    kind: 'password',
    find: new RegExp(String.raw`(["']${ENV_PASSWORD}=)(?!${NOT_SET}["'\\])([^"'\n\\]{3,1024})(?=["'\\])`, 'g'),
    always: true,
  },
  // A password under a name in small letters, like db_password=pa,ss;word in a file of settings: at the start of a
  // line up to a space too, since a name with = sets all of it, also after its object or section, as the diagnostics
  // take "config.db_password=pa,ss" whole. What code assigns stays, like db_password = config.db.password, and a word
  // that only stands for a value, also before the ; or , that ends a line of code. After the names in capitals above,
  // which take theirs whatever it is.
  {
    kind: 'password',
    find: new RegExp(
      String.raw`(^${ENV_START}${SMALL_OWNER}${SMALL_PASSWORD}(?:[ \t]{0,4}=(?![=>~])[ \t]{0,4}|:[ \t]{1,8}))("[^"\n]{1,1024}"|'[^'\n]{1,1024}'|\S{4,1024})`,
      'gm',
    ),
    check: (value, before) => {
      const bare = bareOf(value.replace(/[,;]+$/, ''))
      return bare.length >= 4 && !PLACEHOLDER.test(bare) && !looksLikeCode(bare, before)
    },
    unless: handsOn,
  },
  // And anywhere, where a : or = says that its value follows: "db_password": "…" of JSON, 'db_password' => '…' of PHP,
  // db_password="…" in a call. Like the name password itself, but never without that sign: reset_password(user) is code.
  // Its value stands on its line: under "db_password:" of YAML comes a map, like the file of a secret of Compose.
  {
    kind: 'password',
    find: new RegExp(String.raw`(${SMALL_PASSWORD}["']?[ \t]*${SETS}[ \t]*)${VALUE}`, 'g'),
    named: true,
    unless: handsOn,
  },
  // As a flag with a space before its value, --db_password Hunter2Hunter2, and in a sentence, "the db_password is
  // Hunter2Hunter2" or "db_password က Hunter2Hunter2ပါ": there only a word with a letter and a digit, as "the
  // new_password is too_short" is said of code.
  {
    kind: 'password',
    find: new RegExp(String.raw`((?<![\w-])--${SMALL_PASSWORD}[ \t]+)${ARGUMENT}`, 'g'),
    unless: handsOn,
  },
  {
    kind: 'password',
    find: new RegExp(String.raw`(${SMALL_PASSWORD}[ \t]*(?:\bis\b|\bwas\b|ကို|က)[ \t]*)${VALUE}`, 'gu'),
    strict: true,
    unless: handsOn,
  },
  // A shorter name like smtp_pass or db_pwd is a word of code too, as in first_pass = result or old_pwd=/home/me: only
  // a text in quotes, or a word with a letter and a digit and no sign of code. Not the start of a value with a comma,
  // which the diagnostics take whole, nor of one that goes on: what follows is looked at after the value was found, so
  // that a value is read once also where it is not hidden.
  {
    kind: 'password',
    find: new RegExp(
      String.raw`((?<![A-Za-z0-9_])[a-z][a-z0-9_]{0,60}?_(?:pass|pwd)\b["']?[ \t]*${SETS}[ \t]*)(?![/~.]|[A-Za-z]:[\\/])${VALUE}`,
      'g',
    ),
    check: (value, before) =>
      !looksLikeCode(value, before) &&
      (/^["']/.test(value) ? bareOf(value).length >= 4 : looksSecret(value, true) && !/[()[\]{}<>]/.test(value)),
    unless: (value, after) => (!/^["']/.test(value) && /^(?:[^\s"',;\\]|[,;]\S)/.test(after)) || handsOn(value, after),
  },
  // Like OPENAI_API_KEY=… or DB_PASSWORD: … in a pasted .env file. Not MAX_TOKENS=4096.
  {
    kind: 'key',
    find: /((?:\b|(?<=\\[nrt]))[A-Z0-9_]{0,40}(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?)[A-Z0-9_]{0,40}\s*[:=]\s*)("[^"\n]{8,1024}"|'[^'\n]{8,1024}'|(?:[^\s"',;\\]|\\(?![nrt])){8,1024})/g,
  },
  // In the environment of a command, also a short one: PGPASSWORD=… psql, MYSQL_PWD=…, SMTP_PASS=…, but not a switch
  // like USE_PASSWORD=true. Also after the \n of a text in JSON.
  {
    kind: 'password',
    find: /((?:\b|(?<=\\[nrt]))[A-Z0-9_]{0,40}(?:PASSWORD|PASSWD|PASSPHRASE|_PWD|_PASS)\b\s*[:=]\s*)(?!(?:true|false|yes|no|on|off|null|none)\b)("[^"\n]{3,1024}"|'[^'\n]{3,1024}'|(?:[^\s"',;\\]|\\(?![nrt])){3,1024})/g,
    always: true,
  },
  // A login written as "name@example.com, Pa55word", also with an IP as its host: "root@10.0.0.5, Pa55word". Not the
  // folder of "scp x root@10.0.0.5:/srv/app2", nor the port or the path of a repository, as in
  // "ssh://git@example.com:2222/team/shop.git" and "git@example.com:team2/shop.git": git@ signs in with a key.
  {
    kind: 'password',
    find: /((?<![\w.+-])(?!git@[\w.-]+:[^\s,;]*(?:\/|\.git\b))[\w.+-]+@(?:[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?:\s*[,/|:]\s*|\s+))(?![/~])([^\s,;]{6,})/g,
    strict: true,
  },
]

/**
 * Words that only stand for a value, like <your password>, ${PASSWORD}, YOUR_TOKEN or ****, and the scheme of a token
 * before it, like Bearer.
 */
const PLACEHOLDER =
  /^(?:[<{[$%].*|\*+|x+|\.+|null|none|nil|undefined|true|false|required|optional|empty|string|number|hidden|redacted|changeme|your[_-].*|bearer|basic)$/i

/**
 * What code has where a secret could be, but which is none: a cmdlet like ConvertTo-SecureString, a variable of the
 * environment like process.env.TOKEN, a call, the next flag like -stdin of --password-stdin, a file like password.txt.
 */
const NOT_A_VALUE =
  /^(?:[A-Z][A-Za-z]+-[A-Z][A-Za-z]+|(?:process\.env|os\.environ|import\.meta\.env|System\.getenv)\b.*|[\w.$]+\(.*|[-.].*)$/

/**
 * A property like response.data.token. It is code only where it is assigned without quotes, as in "token =
 * response.data.token": a password can be words with dots too, like "password: correct.horse.battery".
 */
const PROPERTY = /^[A-Za-z_$][A-Za-z_$]*(?:\.[A-Za-z_$][A-Za-z_$]*)+$/
/** What stands before a value that is assigned: "name = ". Not ":=", "==" or "=>". */
const ASSIGNS = /(?:^|[^:=!<>])=\s*$/
/**
 * Where what is assigned is a value and no code, though it has dots: after the key of a properties file, which has dots
 * itself, starts its line and has nothing around its =, like "spring.datasource.password=correct.horse.battery", also
 * after the number of its line, as a file tool or grep -n shows it. Not after "this.token=" or "self.token=".
 */
const PROPERTIES_KEY =
  /^[ \t]{0,40}(?:\d{1,7}(?:[→:\t]|\\t)[ \t]{0,40})?(?!(?:this|self)\.)[A-Za-z_][\w-]{0,60}(?:\.[\w-]{1,60}){1,12}=$/
/** And after a name of two words, which no code has, like "client secret = correct.horse.battery". */
const NAME_OF_WORDS = /^[A-Za-z]{2,20} [A-Za-z]{2,20}\b/

/**
 * Whether the value after `before` is code instead of a secret, like ConvertTo-SecureString, process.env.TOKEN, or the
 * property of "token = response.data.token". `line`: its line up to the value, when more of it is known than `before`.
 */
export function looksLikeCode(value: string, before: string, line = before): boolean {
  const bare = bareOf(value)
  if (NOT_A_VALUE.test(bare)) return true
  if (/^["']/.test(value) || !ASSIGNS.test(before) || !PROPERTY.test(bare)) return false
  return !PROPERTIES_KEY.test(line) && !NAME_OF_WORDS.test(before)
}

/** How far back the start of a line is looked for. */
const LINE = 200

/**
 * The line of a text up to `at`, also the line of a text in JSON after its \n. Of a longer line only its end, after a
 * sign that says so, as no line starts there.
 */
export function lineUpTo(text: string, at: number): string {
  const from = Math.max(0, at - LINE)
  const lead = text.slice(from, at)
  const written = lead.lastIndexOf('\\n')
  const start = Math.max(lead.lastIndexOf('\n') + 1, lead.lastIndexOf('\r') + 1, written < 0 ? 0 : written + 2)
  return start > 0 ? lead.slice(start) : from > 0 ? `…${lead}` : lead
}

/**
 * Scripts that are written without spaces between the words, like Burmese: what follows "password" in them is the next
 * words of the sentence, however long, and their marks are no signs.
 */
const UNSPACED =
  /[\p{Script=Myanmar}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/**
 * What ends what is said about a word in Burmese: ပါ, လို့, and the marks ။ and ၊, with nothing of ASCII after it. The
 * same in Thai, ครับ, ค่ะ and คะ, and in Japanese, です.
 */
const ENDS_SAYING = /^(?:ပါ|လို့|။|၊|ครับ|ค่ะ|คะ|です)\P{ASCII}*$/u

/** Where in a value such a script begins, like at the ပ of "hunter-two!ပါ", or -1. */
export const unspacedAt = (value: string) => value.search(UNSPACED)

/** Whether a word only stands for a value, like <your password>, required or ****. */
export const isPlaceholder = (word: string) => PLACEHOLDER.test(word)

const bareOf = (value: string) => value.replace(/^["']|["']$/g, '').replace(/[.!?)]+$/, '')

/** Whether a value is likely a secret and not a word of a sentence, like "the password is wrong". */
function looksSecret(value: string, strict: boolean): boolean {
  const bare = bareOf(value)
  if (bare.length < 4 || PLACEHOLDER.test(bare)) return false
  if (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(bare) || /^[a-z][a-z0-9+.-]*:\/\//i.test(bare)) return false
  if (/^\d+$/.test(bare)) return !strict && bare.length >= 6
  const mixed = /\d/.test(bare) && /\p{L}/u.test(bare)
  if (strict || UNSPACED.test(bare)) return mixed
  return mixed || /[^\p{L}\p{M}\p{N}]/u.test(bare) || bare.length >= 12
}

/** The end of a private key whose start was cut off, like the last lines of an output: its end and its lines before. */
const KEY_END = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/g
/** A character of base64. */
const BASE64 = /[A-Za-z0-9+/=]/

function withoutKeyTails(text: string, found: (key: string) => void): string {
  let out = ''
  let from = 0
  for (const end of text.matchAll(KEY_END)) {
    // Back over the lines of base64 right before the end, at most 200, each one as long as a line of a key, also with
    // the number of the line in front, as a file tool or grep -n shows it.
    let start = withNumber(text, end.index, from)
    for (let lines = 0; lines < 200; lines++) {
      let lineEnd = start
      if (text[lineEnd - 1] === '\n') lineEnd--
      if (text[lineEnd - 1] === '\r') lineEnd--
      let lineStart = lineEnd
      while (lineStart > from && BASE64.test(text[lineStart - 1] ?? '')) lineStart--
      if (lineEnd - lineStart < 16) break
      start = withNumber(text, lineStart, from)
    }
    if (start === end.index) continue
    out += `${text.slice(from, start)}${HIDDEN} key]`
    from = end.index + end[0].length
    found(text.slice(start, from))
  }
  return out + text.slice(from)
}

/** How long the name of a file in front of a line may be, as grep -rn shows it. */
const FILE_NAME = 260

/**
 * Where a line starts with the number in front of it, like "    23→" of a file tool, "23:" of grep -n, "23\t" of
 * cat -n or "keys/id_rsa:23:" of grep -rn, when `at` follows one: else `at`.
 */
function withNumber(text: string, at: number, from: number): number {
  if (!['→', ':', '\t'].includes(text[at - 1] ?? '')) return at
  let start = at - 1
  const digitsEnd = start
  while (start > from && /\d/.test(text[start - 1] ?? '')) start--
  if (start === digitsEnd) return at
  if (text[start - 1] === ':') {
    // The name of the file, without a space, also with the drive of Windows: C:\keys\id_rsa:23:.
    let name = start - 1
    while (name > from && start - name <= FILE_NAME && !/[\s:]/.test(text[name - 1] ?? '')) name--
    if (text[name - 1] === ':' && /[A-Za-z]/.test(text[name - 2] ?? '') && name - 2 >= from) name -= 2
    return name < start - 1 && (name === from || text[name - 1] === '\n') ? name : at
  }
  while (start > from && /[ \t]/.test(text[start - 1] ?? '')) start--
  return start === from || text[start - 1] === '\n' ? start : at
}

/** The text with its passwords and keys replaced by "[hidden password]" or "[hidden key]", and what was hidden. */
export function hideSecrets(text: string): { text: string; kinds: SecretKind[] } {
  const { hidden, kinds } = hide(text)
  return { text: hidden, kinds: [...kinds] }
}

/** The passwords and keys of a text themselves, to look whether they stand elsewhere too. Nobody may read them. */
export const secretsOf = (text: string): string[] => hide(text).values

function hide(text: string): { hidden: string; kinds: Set<SecretKind>; values: string[] } {
  const kinds = new Set<SecretKind>()
  const values: string[] = []
  const hides = (kind: SecretKind, value: string) => {
    kinds.add(kind)
    values.push(value)
    return `${HIDDEN} ${kind}]`
  }
  let hidden = text
  for (const pattern of KEYS) hidden = hidden.replace(pattern, (key) => hides('key', key))
  hidden = withoutKeyTails(hidden, (key) => void hides('key', key))
  for (const { kind, find, always = false, named = false, strict = false, check, unless } of NAMED) {
    hidden = hidden.replace(find, (match, before: string, value: string, at: number, all: string) => {
      // Not the word "password" of a secret hidden before, nor that secret again, nor the name of one that the chat
      // hid as "🔑 password (hidden)" (secrets.ts of the protocol).
      if (
        all.startsWith(`${HIDDEN} `, at - HIDDEN.length - 1) ||
        value.startsWith(HIDDEN) ||
        value.startsWith('(hidden)')
      )
        return match
      const bare = bareOf(value)
      if (PLACEHOLDER.test(bare)) return match
      if (unless?.(value, all.slice(at + match.length, at + match.length + 2))) return match
      // In a sentence, a value without quotes ends where a script without spaces begins: the ပါ of "password က
      // hunter-two!ပါ" is the next word, which stays. Not after a : or =, where all of it is the value.
      const inSentence = !check && !always && !(named && /[:=]\s*$/.test(before)) && !/^["']/.test(value)
      const end = inSentence ? unspacedAt(value) : -1
      const word = end >= 4 ? value.slice(0, end) : ''
      // A word right before ပါ, လို့, ။ or ၊ is what was named, whatever it looks like: sunshine of "password က
      // sunshineပါ" or qwert of "password ကို qwertလို့ ပြောင်းထားတယ်". Not a word that goes on, like the reset of
      // "password က resetလုပ်ဖို့ လိုတယ်".
      const ended = word !== '' && !strict && ENDS_SAYING.test(value.slice(end)) && bareOf(word).length >= 4
      const line = `${lineUpTo(all, at)}${before}`
      if (
        word &&
        !PLACEHOLDER.test(bareOf(word)) &&
        !looksLikeCode(word, before, line) &&
        (ended || looksSecret(word, strict))
      )
        return `${before}${hides(kind, bareOf(word))}${value.slice(end)}`
      const secret = check
        ? check(value, before)
        : always ||
          (!looksLikeCode(value, before, line) &&
            ((named && /[:=]\s*$/.test(before) && bare.length >= 4) || looksSecret(value, strict)))
      return secret ? `${before}${hides(kind, bare)}` : match
    })
  }
  return { hidden, kinds, values }
}

/** The text with its passwords and keys hidden. */
export const withoutSecrets = (text: string): string => hideSecrets(text).text

/** What stands in the place of something hidden: here, and in a chat (secrets.ts of the protocol). */
export const MARKED = /🔑 [^\n()]{1,80} \(hidden\)|\[hidden[^\]\n]{0,20}\]|•••/gu
/** A value as a shell takes one: a word, or something in quotes in which it runs nothing. */
const [WORD, QUOTED] = [/[^\s'"$`\\;&|<>(){}]+/y, /'[^'\n]*'|"[^"$`\\\n]*"/y]
const endOf = (value: RegExp, text: string, at: number): number | null => {
  value.lastIndex = at
  return value.test(text) ? value.lastIndex : null
}
/** So many hidden parts are looked at, more than a command has. */
const MOST_MARKS = 10

/**
 * Whether all that is hidden of a command is values, one for each mark, so that the rest of it says what it does. What
 * looks like a private key, or like the password of an address, may have a whole other command in it.
 */
export function hidesOnlyValues(line: string, hidden: string): boolean {
  const [first = '', ...parts] = hidden.split(MARKED)
  if (parts.length === 0) return true
  if (parts.length > MOST_MARKS || !line.startsWith(first)) return false
  // Where a value may begin, and from there where what stands after it may end. Each word is gone through once for each
  // mark, because one pattern of all of them would try every way to share a long word among them, for hours.
  let begins = [first.length]
  for (const part of parts) {
    const ends = new Set<number>()
    let read = 0
    for (const at of begins) {
      if (at < read) continue
      const quoted = endOf(QUOTED, line, at)
      const last = quoted ?? endOf(WORD, line, at)
      if (last === null) continue
      for (let end = quoted ?? at + 1; end <= last; end++) if (line.startsWith(part, end)) ends.add(end + part.length)
      if (quoted === null) read = last
    }
    begins = [...ends].sort((one, other) => one - other)
  }
  return begins.includes(line.length)
}

/**
 * The same with every text in a value, each by itself and with the name that it has there: in the JSON of the whole, a
 * password in quotes, like `password="…"` in a command, has a \ before them and looks like none any more.
 */
export function maskedIn<T>(value: T, name: string | null = null): T {
  if (typeof value === 'string') {
    const masked = withoutSecrets(value)
    if (masked !== value || name === null || value.includes(HIDDEN)) return masked as T
    const [hidden] = hideSecrets(`${JSON.stringify(name)}: ${JSON.stringify(value)}`).kinds
    return (hidden ? `${HIDDEN} ${hidden}]` : value) as T
  }
  if (Array.isArray(value)) return value.map((each) => maskedIn(each, name)) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, maskedIn(each, key)])) as T
}

/** A value as JSON without its passwords and keys. `cut`: shortens it, after that, or half of a key would stay. */
export const safeJson = (
  value: unknown,
  cut: (value: unknown) => unknown = (whole) => whole,
  write: (value: unknown) => string | undefined = JSON.stringify,
): string => withoutSecrets(write(cut(maskedIn(value))) ?? '')
