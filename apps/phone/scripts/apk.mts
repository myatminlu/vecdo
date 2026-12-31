import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// Looks at what an APK asks of Android, because every library can add to it and nobody sees that in app.json:
//
//   node apps/phone/scripts/apk.mts apps/phone/android/app/build/outputs/apk/release/app-release.apk

/** All that the app may ask for, and why. Nothing uses the network yet, but React Native asks for it all the same. */
const MAY: Record<string, string> = {
  'android.permission.INTERNET': 'the line to the computer of the user, once that is built',
  'android.permission.VIBRATE': 'what a finger feels',
  'android.permission.USE_BIOMETRIC': 'the lock',
  'android.permission.USE_FINGERPRINT': 'the lock on an older Android',
  // Android itself gives it to each app, for messages that it sends itself.
  'dev.vecdo.phone.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION': 'the app itself',
}
/** What other apps may open: the app, and what Android itself starts to make it faster (it needs a right of the system). */
const OPEN = ['dev.vecdo.phone.MainActivity', 'androidx.profileinstaller.ProfileInstallReceiver']

const [apk] = process.argv.slice(2)
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
if (!apk || !sdk) throw new Error('Say which APK, and where the SDK of Android is (ANDROID_HOME)')
const tools = join(sdk, 'build-tools')
const [newest] = readdirSync(tools).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
if (!newest) throw new Error(`No build tools in ${tools}`)
const tree = execFileSync(join(tools, newest, 'aapt2'), ['dump', 'xmltree', apk, '--file', 'AndroidManifest.xml'], {
  encoding: 'utf8',
})

interface Part {
  tag: string
  has: Record<string, string>
}
const parts: Part[] = []
for (const line of tree.split('\n')) {
  const tag = /^\s*E: ([\w-]+)/.exec(line)?.[1]
  if (tag) parts.push({ tag, has: {} })
  const [, name, value] =
    /^\s*A: (?:\S+:)?(\w+)(?:\(0x[\da-f]+\))?=(?:"([^"]*)".*|(\S+).*)$/.exec(line)?.filter(Boolean) ?? []
  const last = parts.at(-1)
  if (last && name && value !== undefined) last.has[name] = value
}

const wrong: string[] = []
const asked = parts.filter(({ tag }) => tag.startsWith('uses-permission')).map(({ has }) => has.name ?? '?')
for (const name of asked) if (!(name in MAY)) wrong.push(`It asks for ${name}`)
for (const { tag, has } of parts) {
  if (has.exported === 'true' && !OPEN.includes(has.name ?? ''))
    wrong.push(`Other apps can open the ${tag} ${has.name}`)
}
const app = parts.find(({ tag }) => tag === 'application')?.has
if (!app) throw new Error('This APK has no application')
if (app.allowBackup !== 'false') wrong.push('Android may copy what it keeps to a backup')
if (app.usesCleartextTraffic === 'true') wrong.push('It may talk without encryption')
if (app.debuggable === 'true') wrong.push('Anybody with a cable can look into it')

for (const line of wrong) console.error(`✗ ${line}`)
if (wrong.length > 0) process.exit(1)
console.log(
  `✓ It asks for ${asked.length} things, all of them known: ${asked.map((name) => name.split('.').at(-1)).join(', ')}`,
)
