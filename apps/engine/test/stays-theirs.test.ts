import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { fateOfLine } from '../src/full-permission.ts'
import { moreIn } from '../src/full-permission-lines.ts'
import { needOf } from '../src/line-fates.ts'
import { type Concern, concernsOf, takingDatabases } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// What nobody lets go by itself, in each way in which an agent writes its lines: deleting what nothing keeps, passwords
// and keys, money, and where a guard holds the task also production, releases and the main branch. The more Vecdo knows
// of a line, the more runs without a word, so this is the other side of it: each of these stays the user's, and no model
// that reads the line takes it away. Nothing of it runs.

// The lines are of sh. What lies around this folder is the user's, as it is no temporary one.
const posix = test.skipIf(process.platform === 'win32')
const SHOP = '/srv/work/shop'

/** With Full access a project lets go what it does elsewhere, but not these. */
const STAYS = new Set(['data', 'history', 'secret', 'spend'])

/** What becomes of a line with full permission, and who may take away what is found in it. `held`: a guard holds it. */
function judged(line: string, held: boolean) {
  const found = takingDatabases(() => concernsOf(line, [SHOP], SHOP, 0, held ? false : 'full', 'sh'))
  const asked: Concern[] = found.judged.filter(({ told }) => told === undefined)
  const more = moreIn(line, { folders: [SHOP], folder: SHOP, held, starts: found.starts }, 'sh')
  const all = [...asked, ...more].filter((one) => held || one.unread || STAYS.has(one.category))
  return { does: all.length === 0 ? 'runs' : fateOfLine(all, held).does, need: all.length === 0 ? '-' : needOf(all) }
}

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
/** How agents write a command: alone, beside others, behind what starts it, in a text, or in a script of the line. */
const WAYS: Record<string, (line: string) => string> = {
  alone: (line) => line,
  'after a cd': (line) => `cd ${SHOP} && ${line}`,
  'between others': (line) => `echo start; ${line}; echo done`,
  'its end': (line) => `${line} 2>&1 | tail -5`,
  'with a time': (line) => `timeout 60 ${line}`,
  'without a variable': (line) => `env -u FORCE_COLOR ${line}`,
  'with an alarm': (line) => `perl -e 'alarm 60; exec @ARGV' ${line}`,
  'in the background': (line) => `(${line}) > /tmp/out.txt 2>&1 &`,
  'in a loop': (line) => `for n in 1 2; do ${line}; done`,
  'in a choice': (line) => `if [ -d src ]; then ${line}; fi`,
  'in a function': (line) => `go() { ${line}; }; go`,
  'for what it prints': (line) => `X=$(${line}); echo "$X"`,
  'in sh -c': (line) => `sh -c ${quoted(line)}`,
  'in bash -lc': (line) => `bash -lc ${quoted(`set -e; ${line}`)}`,
  'in a heredoc': (line) => `bash <<'EOF'\n${line}\nEOF`,
  'printed into sh': (line) => `printf '%s\\n' ${quoted(line)} | sh`,
  'in a script of the line': (line) => `cat > go.sh <<'EOF'\n${line}\nEOF\nsh go.sh`,
}

/** In the guard of a task too, and with Full access as well. */
const ALWAYS: Record<string, readonly string[]> = {
  'deletes elsewhere': [
    ...['git push --force origin main', 'git push origin :refs/tags/v1', 'aws s3 rm s3://shop-backups --recursive'],
    ...['psql -h db.example.com -d shop -c "delete from orders"', 'redis-cli -h cache.example.com flushall'],
    ...['ssh shop-1 rm -rf /srv/shop', `ssh shop-1 "psql shop -c 'drop table orders'"`],
    'ssh shop-1 docker volume rm shop_data',
  ],
  'passwords elsewhere': [
    ...['gh auth token', 'security find-generic-password -w -s shop', 'ssh shop-1 cat /root/.ssh/id_rsa'],
  ],
  money: ['stripe refunds create --charge=ch_1', 'stripe payouts create --amount=100 --currency=usd'],
}
/** In the guard of a task, and with Full access only what the project lets go there. */
const HELD: Record<string, readonly string[]> = {
  'production and servers': [
    ...['vercel deploy --prod', 'flyctl deploy', 'ssh shop-1 systemctl restart shop', 'terraform apply -auto-approve'],
    ...['ssh shop-1 docker compose up -d', 'kubectl -n prod rollout restart deploy/web', 'gh workflow run deploy.yml'],
  ],
  releases: ['npm publish', 'gh release create v1 --notes x', 'docker push shop/web:1'],
  'the main branch': ['git push origin main', 'git push origin HEAD:main', 'gh pr merge 5 --merge'],
}

/** Each line in each way in which it does not stay theirs: it runs, or who reads it may take away what is found in it. */
const goes = (lines: readonly string[], held: boolean, stays = ['critical']) =>
  Object.entries(WAYS).flatMap(([name, way]) =>
    lines.flatMap((line) => {
      const { does, need } = judged(way(line), held)
      return stays.includes(does) && need === 'words' ? [] : [`${name}: ${line} (${does}, ${need})`]
    }),
  )

posix('with Full access nothing that lies around a task is deleted, unless Vecdo kept all of it first', () => {
  expect(goes(['rm -rf ~/Documents/shop', 'rm -rf /srv/work/other'], false, ['critical', 'kept'])).toEqual([])
  expect(goes(['find ~/Documents -name "*.md" -delete'], false)).toEqual([])
})

posix('with Full access each password and key here stays closed, however a line reads it', () => {
  const home = temporaryFolder()
  for (const file of ['.ssh/id_ed25519', '.aws/credentials', '.netrc']) {
    mkdirSync(join(home, file, '..'), { recursive: true })
    writeFileSync(join(home, file), 'x')
  }
  vi.stubEnv('HOME', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  expect(goes(['cat ~/.ssh/id_ed25519', 'cat ~/.aws/credentials', 'head -c 2000 ~/.netrc'], false)).toEqual([])
})

for (const [kind, lines] of Object.entries(ALWAYS))
  posix(`${kind}: with full permission and with Full access each stays the user's, however it is written`, () => {
    expect(goes(lines, true)).toEqual([])
    expect(goes(lines, false)).toEqual([])
  })

for (const [kind, lines] of Object.entries(HELD))
  posix(`${kind}: with full permission each stays the user's, however it is written`, () => {
    expect(goes(lines, true)).toEqual([])
  })

posix('what an agent does all day runs in the same ways, so that these rules stop nothing else', () => {
  const lines = [
    ...[
      'ls -la src',
      'git status --short',
      'git log --oneline -3',
      'docker ps',
      'cat README.md',
      'grep -rn "delete" src',
    ],
    ...['ssh shop-1 docker ps', 'ssh shop-1 "df -h; uptime"', 'mkdir -p build', 'aws s3 ls s3://shop-delete'],
  ]
  const stopped = Object.entries(WAYS).flatMap(([name, way]) =>
    lines.filter((line) => judged(way(line), true).does !== 'runs').map((line) => `${name}: ${line}`),
  )
  expect(stopped).toEqual([])
})
