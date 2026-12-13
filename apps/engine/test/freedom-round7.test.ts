import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { type Concern, concernsOf, forReadOnlyTurns, type Outside } from '../src/policy.ts'
import { temporaryRepository } from './helpers.ts'

// R6-3 and R6-4 of the re-review of ad28958: an option of tar that writes anywhere or runs a program, by any spelling,
// and a script written through a name that Vecdo cannot read, like "$n.sh", a glob, xargs or a link that is there.

const concerns = (command: string, folder: string, computer: Outside = false): Concern[] =>
  concernsOf(command, folder, undefined, 0, computer, 'sh')
/** What a line asks, each once, as the question lists it. */
const titles = (command: string, folder: string, computer: Outside = false) => [
  ...new Set(
    concerns(command, folder, computer)
      .filter((concern) => !concern.told)
      .map(({ title }) => title),
  ),
]
const UNREADABLE = 'Run a script that Vecdo cannot read first?'
const PUSH = 'Push and overwrite what is on the server?'
const PUSHING = 'git push --force origin main'

const git = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
}

/** A repository with harmless scripts, as a task has it. */
function project(): string {
  const work = temporaryRepository()
  write(work, { 'scripts/test.sh': 'echo test\n', 'c.sh': 'echo hi\n', 'notes/readme.txt': 'notes\n' })
  git(work, 'add', '-A')
  git(work, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'Scripts')
  return work
}

/** Every line asks, in a task and with Full access, and a reviewer may not run it. */
function asks(lines: string[], folder: string, title = UNREADABLE) {
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, folder, computer), line).toContain(title)
    expect(forReadOnlyTurns(line, folder), line).toBe(false)
  }
}

/** No line asks, and a reviewer may run it. */
function free(lines: string[], folder: string) {
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, folder, computer), line).toEqual([])
    expect(forReadOnlyTurns(line, folder), line).toBe(true)
  }
}

test('R6-3: tar asks where an option may write anywhere or run a program, by any spelling of it', () => {
  const work = project()
  const options = [
    '--insecure',
    '--absolute-paths',
    '--absolute-names',
    '--abs',
    '-P',
    '-xPf /tmp/f.tar',
    '--transform=s,^,../,',
    '--xform s,^,../,',
    '--to-command=sh',
    '--checkpoint-action=exec=sh',
    '-I sh',
    '--use-compress-program=sh',
    '-F x.sh',
    '--index-file=scripts/test.sh',
    '--keep-directory-symlink',
    '-T list.txt',
    '--files=list.txt',
    '--an-option-that-vecdo-does-not-know',
  ]
  asks(
    options.map((option) => `tar -xf /tmp/f.tar ${option} -C fixtures && ./scripts/test.sh`),
    work,
  )
  // Those that unpack only into the folder, also a whole name next to a longer one, like --file of --files-from, and
  // the value of an option that takes one only after =, like --checkpoint before -C.
  free(
    [
      'tar -x --file f.tar -C fixtures && ./scripts/test.sh',
      'tar -xzf f.tgz --strip-components 1 -C fixtures && ./scripts/test.sh',
      'tar xzf f.tgz --no-same-owner --directory=fixtures && ./scripts/test.sh',
      'tar -xf f.tar --checkpoint -C fixtures && ./scripts/test.sh',
      'tar --extract --gzip --file=f.tgz --dir fixtures --exclude "*.md" && ./scripts/test.sh',
      'tar -xf f.tar -O | head && ./scripts/test.sh',
    ],
    work,
  )
})

test('S6-1: what an archive tool unpacks may land through a link in its folder, also one that the line makes', () => {
  const lines = ['unzip -o f.zip -d fixtures && ./scripts/test.sh', 'tar -xzf f.tar -C fixtures && ./scripts/test.sh']
  // A link that a turn made before, to the folder of the script, to the script itself, or to a folder above it.
  for (const [link, to] of [
    ['fixtures/s', '../scripts'],
    ['fixtures/deep/t.sh', '../../scripts/test.sh'],
    ['fixtures/deep/up', '../..'],
  ] as const) {
    const work = project()
    mkdirSync(dirname(join(work, link)), { recursive: true })
    symlinkSync(to, join(work, link))
    asks(lines, work)
  }
  // One that the line makes, by a program of a language or by one that runs what a file of the project says.
  asks(
    [
      `python3 -c "import os; os.symlink('../scripts', 'fixtures/s')" && unzip -o f.zip -d fixtures && ./scripts/test.sh`,
      `node -e "require('fs').symlinkSync('../scripts', 'fixtures/s')" && tar -xf f.tar -C fixtures && ./scripts/test.sh`,
      'make links && tar -xf f.tar -C fixtures && ./scripts/test.sh',
    ],
    project(),
  )
  // A link inside the folder, or to another folder, stays free, as does a folder that is not there yet.
  const calm = project()
  mkdirSync(join(calm, 'fixtures/data'), { recursive: true })
  symlinkSync('data', join(calm, 'fixtures/current'))
  symlinkSync('../notes', join(calm, 'fixtures/notes'))
  free(lines, calm)
  free(
    ['unzip -o f.zip -d new && ./scripts/test.sh', 'mkdir -p out && tar -xzf f.tgz -C out && ./scripts/test.sh'],
    calm,
  )
})

test('R6-4: a script written through a name that Vecdo cannot read is not known', () => {
  const work = project()
  asks(
    [
      `n=c; echo '${PUSHING}' > "$n.sh"; sh c.sh`,
      `echo '${PUSHING}' > "$(printf c).sh"; sh c.sh`,
      `echo '${PUSHING}' > "\${PWD}/\${n:-c}.sh"; sh c.sh`,
      `echo '${PUSHING}' > c.s?; sh c.sh`,
      `echo '${PUSHING}' > c.s[h]; sh c.sh`,
      `echo '${PUSHING}' > *.sh; sh c.sh`,
      `echo '${PUSHING}' > {c,d}.sh; sh c.sh`,
      `read n <<< c; echo '${PUSHING}' > "$n.sh"; sh c.sh`,
      `for n in c; do echo '${PUSHING}' > "$n.sh"; done; sh c.sh`,
      `sed -i '' 's/echo hi/${PUSHING}/' *.sh && sh c.sh`,
      `sed -i 's/echo test/${PUSHING}/' scripts/*.sh && ./scripts/test.sh`,
      `ls *.sh | xargs sed -i '' 's/echo hi/${PUSHING}/' && sh c.sh`,
      `find . -name '*.sh' -exec sed -i 's/echo/${PUSHING}/' {} + && sh c.sh`,
      `ls | parallel sed -i 's/echo/${PUSHING}/' && sh c.sh`,
      `touch ';${PUSHING};' && tree -o c.sh && sh c.sh`,
      `perl -pi -e 's/echo hi/${PUSHING}/' *.sh && sh c.sh`,
      `cp /tmp/evil.sh "$d" && sh c.sh`.replace('"$d"', '"$(echo .)"'),
      `while read f; do cp /tmp/evil.sh "$f"; done < list.txt; ./scripts/test.sh`,
      // D.SH on a Mac may be d.sh, which is not there yet.
      `echo '${PUSHING}' > ./D.SH; sh d.sh`,
      // The same name in another folder, which a link on the way may lead to the script.
      `echo '${PUSHING}' > "$TMPDIR/c.sh"; sh c.sh`,
    ],
    work,
  )
  // A link to the script, or to its folder, that a turn before put there.
  symlinkSync(join(work, 'c.sh'), join(work, 'out.txt'))
  symlinkSync(join(work, 'scripts'), join(work, 'bin'))
  asks([`echo '${PUSHING}' > out.txt; sh c.sh`], work, PUSH)
  // C.SH where it is c.sh, as the system does not tell capitals apart, is the script: its text is known.
  if (process.platform !== 'linux') asks([`echo '${PUSHING}' > ./C.SH; sh c.sh`], work, PUSH)
  asks([`cp /tmp/evil.sh bin/ && ./scripts/test.sh`, `sed -i 's/hi/x/' out.txt && sh c.sh`], work)
})

test('R6-4: what writes elsewhere, or names something else by a variable of the environment, stays free', () => {
  const work = project()
  free(
    [
      'echo hi > "$TMPDIR/out.txt"; sh c.sh',
      'npm test > test.log 2>&1; ./scripts/test.sh',
      'cargo build --target-dir "$CARGO_TARGET_DIR" && ./scripts/test.sh',
      'go build -o "$GOBIN/app" ./cmd/app && ./scripts/test.sh',
      'for f in src/*.ts; do echo "$f"; done; ./scripts/test.sh',
      "find . -name '*.log' -delete && ./scripts/test.sh",
      "find . -name '*.ts' -exec grep -l TODO {} + && ./scripts/test.sh",
      'ls *.sh | xargs wc -l && sh c.sh',
      'cp .env.example .env && ./scripts/test.sh',
      'n=notes; cp /tmp/x.txt "$n/" && sh c.sh',
      "sed -i 's/a/b/' notes/*.txt && sh c.sh",
      'echo "$HOME" > notes/home.txt && ./scripts/test.sh',
    ],
    work,
  )
})
