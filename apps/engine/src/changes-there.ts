import { split } from './line-forms.ts'
import { programOf } from './shell.ts'

// What surely changes something on the computer on which it runs, for lines that go to a server (over-there.ts). It is no
// list of all that does: of what stands in no list, neither here nor in shows-only.ts, Vecdo cannot tell it, and then
// whoever reads the line says it (line-fates.ts). What stands here Vecdo knows itself, so no reader takes it away.
//
// A word counts wherever it stands behind its program. So a container that is called "start" makes a line one that is
// asked, as before, and nothing that changes something is overlooked because of an option in front of it.

/** Programs that change something whatever their words are, once it is known that they do not only show something. */
const ALWAYS = split(
  `cp mv dd tee ln install touch mkdir chmod chown chgrp chattr setfacl patch rsync scp sftp unzip crontab at batch kill
  pkill killall reboot shutdown halt poweroff telinit useradd userdel usermod groupadd groupdel groupmod adduser deluser
  addgroup delgroup passwd chpasswd gpasswd visudo mount umount swapon swapoff mkswap modprobe insmod rmmod certbot
  logrotate update-rc.d update-grub gzip gunzip bzip2 bunzip2 xz unxz zstd unzstd`,
)

const PACKAGES = split(
  `install i in add remove rm purge autoremove autoclean clean erase uninstall un upgrade dist-upgrade full-upgrade
  update reinstall downgrade link refresh ci require`,
)
const CONTAINERS = split(
  `run start stop restart kill rm rmi remove pause unpause update rename create build pull push tag commit cp load import
  login logout up down prune connect disconnect deploy scale init join leave promote demote rollback set`,
)
const SERVICES = split('start stop restart reload force-reload condrestart try-restart zap')

/** The words with which a program changes something that also only shows. */
const BY_WORD = new Map<string, ReadonlySet<string>>([
  [
    'systemctl',
    split(
      `start stop restart reload try-restart reload-or-restart try-reload-or-restart enable disable reenable mask unmask
      preset daemon-reload daemon-reexec isolate kill clean freeze thaw set-property set-environment unset-environment
      edit revert link set-default reset-failed poweroff reboot halt kexec suspend hibernate rescue emergency`,
    ),
  ],
  ...['service', 'rc-service', 'invoke-rc.d', 'initctl'].map((name) => [name, SERVICES] as const),
  ...['docker', 'podman', 'nerdctl', 'docker-compose'].map((name) => [name, CONTAINERS] as const),
  ...['kubectl', 'oc'].map(
    (name) =>
      [
        name,
        split(
          `apply create delete edit patch replace scale autoscale rollout set annotate label cordon uncordon drain taint
          expose run cp debug attach proxy port-forward`,
        ),
      ] as const,
  ),
  ['helm', split('install upgrade uninstall un delete del rollback push')],
  ...[
    ...split('apt apt-get aptitude yum dnf apk zypper brew snap flatpak pip pip3 npm pnpm yarn bun gem cargo composer'),
  ].map((name) => [name, PACKAGES] as const),
  ['dpkg', split('-i -r -P --install --remove --purge --configure --unpack')],
  ['pacman', split('-S -Syu -Syyu -Sy -R -Rs -Rns -U')],
  [
    'git',
    split(
      `pull merge rebase cherry-pick revert commit am apply add mv rm push checkout switch restore reset stash clean clone
      init gc prune submodule`,
    ),
  ],
  ['pm2', split('start stop restart reload delete del kill save resurrect startup unstartup update scale reset flush')],
  ['supervisorctl', split('start stop restart reload reread update signal shutdown add remove clear')],
  ['nginx', split('-s')],
  ...['apachectl', 'apache2ctl', 'httpd'].map((name) => [name, split('-k start stop restart graceful')] as const),
  ['caddy', split('run start stop reload')],
  ...['iptables', 'ip6tables', 'ipset'].map(
    (name) => [name, split('-A -D -I -R -F -P -N -X -Z add del create destroy flush')] as const,
  ),
  ['nft', split('add create insert replace delete destroy flush reset -f --file')],
  ['ufw', split('allow deny reject limit enable disable reload reset delete insert route default logging')],
  ['firewall-cmd', split('--reload --complete-reload --runtime-to-permanent --permanent')],
  ['sysctl', split('-w --write -p --load --system')],
  ['hostnamectl', split('hostname set-hostname set-icon-name set-chassis')],
  ['timedatectl', split('set-time set-timezone set-local-rtc set-ntp')],
  ['journalctl', split('--rotate --flush --sync --relinquish-var')],
])

/** How options begin with which a program changes something: of sed and perl the file in its place, of curl what it sends. */
const BY_OPTION = new Map<string, readonly string[]>([
  ...['sed', 'gsed', 'perl', 'ruby', 'yq'].map((name) => [name, ['-i', '--in-place', '--inplace']] as const),
  ['curl', ['--data', '--form', '--upload-file', '--json']],
  ['wget', ['--post-data', '--post-file', '--body-data', '--body-file']],
  ['journalctl', ['--vacuum']],
  // What the system says of itself, which these empty, and the connections that it has.
  ['dmesg', ['-C', '-c', '--clear', '--read-clear', '-D', '-E', '-n', '--console']],
  ['ss', ['-K', '--kill']],
])

/** Methods of a page with which nothing is asked to change. */
const LOOKS = split('GET HEAD OPTIONS')
/** Letters of curl behind which a value stands, which is no more letters of it, like -o/dev/null. */
const CURL_TAKES = new Set('AbcCDeEHKmoPQrtuUwxYyz')
/** Those with which it sends something. */
const CURL_SENDS = new Set('dFT')

/** The option with which a program writes a file, by its letter and its name, and the letters that take a value. */
interface Writes {
  letters: string
  names: readonly string[]
  takes: string
}
const WRITES: ReadonlyMap<string, Writes> = new Map([
  ['sort', { letters: 'o', names: ['--output'], takes: 'koStT' }],
  ['shuf', { letters: 'o', names: ['--output'], takes: 'ino' }],
  ['tree', { letters: 'o', names: [], takes: 'HILPTo' }],
  ['curl', { letters: 'ocD', names: ['--output', '--cookie-jar', '--dump-header'], takes: [...CURL_TAKES].join('') }],
])
/** What keeps nothing of what is written there, and folders in which it is gone by itself one day. */
const KEEPS_NOTHING = split('- /dev/null /dev/stdout /dev/stderr /dev/tty /dev/fd/1 /dev/fd/2')
const TEMPORARY = ['/tmp/', '/var/tmp/', '/dev/shm/']
const isKept = (file: string): boolean =>
  !KEEPS_NOTHING.has(file) && (file.includes('..') || !TEMPORARY.some((folder) => file.startsWith(folder)))

/** The files that a program writes by such an option, in each way in which it may stand there. */
function filesOf(args: readonly string[], { letters, names, takes }: Writes): string[] {
  return args.flatMap((arg, n) => {
    const next = args[n + 1] ?? ''
    const name = names.find((each) => arg === each || arg.startsWith(`${each}=`))
    if (name !== undefined) return [arg === name ? next : arg.slice(name.length + 1)]
    const at =
      arg.startsWith('-') && !arg.startsWith('--') ? [...arg].findIndex((letter) => takes.includes(letter)) : -1
    return at > 0 && letters.includes(arg[at] ?? '') ? [arg.slice(at + 1) || next] : []
  })
}

/** Whether tar unpacks files there, or packs some into one that is kept: not that it lists them, or prints what it packs. */
function packs(args: readonly string[]): boolean {
  const [first = '', ...rest] = args
  const own = [first, ...rest.filter((arg) => arg.startsWith('-'))]
  const has = (letters: string, ...names: string[]) =>
    own.some(
      (arg, n) =>
        names.includes(arg) ||
        (!arg.startsWith('--') && (n === 0 || arg.startsWith('-')) && [...letters].some((each) => arg.includes(each))),
    )
  if (has('t', '--list')) return false
  if (has('x', '--extract', '--get')) return !has('O', '--to-stdout')
  const at = args.findIndex((arg, n) => (n === 0 || arg.startsWith('-')) && !arg.startsWith('--') && arg.includes('f'))
  const files = at < 0 ? [] : [args[at + 1] ?? '']
  return [...files, ...args.filter((arg) => arg.startsWith('--file=')).map((arg) => arg.slice('--file='.length))].some(
    (file) => file !== '' && isKept(file),
  )
}

/** Whether awk prints into a file that its program names, as in `print > "/srv/a"`. A number is only compared. */
const printsInto = (program: string): boolean =>
  program
    .split('>')
    .slice(1)
    .map((after) => after.trim())
    .some((after) => after.startsWith('"') && isKept(after.slice(1).split('"')[0] ?? ''))

const isNumber = (text: string): boolean => text !== '' && [...text].every((letter) => '0123456789.'.includes(letter))

/** Whether the words of a program that only shows something at other times say that it changes something. */
function saysChange(name: string, args: readonly string[]): boolean {
  const others = args.filter((arg) => !arg.startsWith('-'))
  const writes = WRITES.get(name)
  if (writes && filesOf(args, writes).some(isKept)) return true
  switch (name) {
    case 'tar':
    case 'bsdtar':
      return packs(args)
    case 'curl':
      // By the name that stands in the address.
      return args.some(
        (arg) => arg === '--remote-name' || (arg.startsWith('-') && !arg.startsWith('--') && arg.endsWith('O')),
      )
    case 'uniq':
      return others.length > 1
    case 'hostname':
      return others.length > 0 || args.some((arg) => arg === '-F' || arg === '-b')
    case 'date':
      return args.some((arg) => arg === '-s' || arg.startsWith('--set')) || others.some(isNumber)
    case 'awk':
    case 'gawk':
    case 'mawk':
      return args.some(printsInto)
  }
  return false
}

/** Whether a program surely changes something there with these words. `program`: as its name or its path says it. */
export function changesThere(program: string, args: readonly string[]): boolean {
  const name = programOf(program)
  if (ALWAYS.has(name)) return true
  const words = BY_WORD.get(name)
  if (words && args.some((arg) => words.has(arg))) return true
  if (name === 'sysctl' && args.some((arg) => arg.includes('='))) return true
  const begins = BY_OPTION.get(name)
  if (begins && args.some((arg) => begins.some((option) => arg.startsWith(option)))) return true
  if (saysChange(name, args)) return true
  return (name === 'curl' || name === 'wget') && args.some((arg, n) => asksToChange(arg, args[n + 1] ?? ''))
}

/** Whether a word of curl or wget says that a page gets something, or is asked for more than to show itself. */
function asksToChange(arg: string, next: string): boolean {
  const isOther = (method: string) => !LOOKS.has(method.toUpperCase())
  for (const option of ['--request', '--method']) {
    if (arg === option) return isOther(next)
    if (arg.startsWith(`${option}=`)) return isOther(arg.slice(option.length + 1))
  }
  if (!arg.startsWith('-') || arg.startsWith('--')) return false
  for (let n = 1; n < arg.length; n++) {
    const letter = arg[n] ?? ''
    if (CURL_SENDS.has(letter)) return true
    if (letter === 'X') return isOther(arg.slice(n + 1) || next)
    if (CURL_TAKES.has(letter)) return false
  }
  return false
}
