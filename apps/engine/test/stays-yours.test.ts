import { randomUUID } from 'node:crypto'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type FullAccess, PERMISSION, type Stays } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { judge } from '../src/authority.ts'
import type { Critical } from '../src/full-permission.ts'
import { moreIn } from '../src/full-permission-lines.ts'
import { concernsOf } from '../src/policy.ts'
import type { Dialect } from '../src/shell.ts'
import {
  ONLY_THEIR_WORDS,
  staysInLine,
  staysOfConcern,
  staysOfKinds,
  staysTheirs,
  staysTold,
} from '../src/stays-yours.ts'
import { inLine } from '../src/vecdo-bot-lines.ts'
import { DEPLOY, free, logOf, MERGE, outsideAgain, RELEASE, TO_MAIN } from './full-permission-setup.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'
import { answers, DONE, shop } from './merges-setup.ts'
import {
  afterTurns,
  agreed,
  LEFT_OUT,
  leftRows,
  RAN,
  says,
  times,
  together,
  tool,
  uses,
  type World,
  wordsOf,
  write,
} from './vecdo-bot-setup.ts'

// What the user keeps for themselves holds however freely agents work, as the owner asked on 2026-12-29: "merges of web
// frontends are mine". First what counts as that, without an engine, then every way in which something could do it.

const WEB = { 'package.json': JSON.stringify({ dependencies: { next: '16' } }) }
/** The same where Vecdo runs checks, before which it would install what a `package.json` needs. */
const SITE = { 'next.config.mjs': 'export default {}\n' }
const YOU_KEEP = 'You keep merging into the main branch for yourself'

function folder(files: Record<string, string> = {}, remote = ''): string {
  const root = temporaryFolder()
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  if (remote) {
    mkdirSync(join(root, '.git'), { recursive: true })
    writeFileSync(join(root, '.git', 'config'), `[remote "origin"]\n\turl = ${remote}\n`)
  }
  return root
}

/** A task of the project `Api`, which is no web frontend, beside another project that is one. */
function store(set: Partial<FullAccess>, { own = {}, task = {}, more = {} } = {}) {
  const at = {
    api: folder(own, 'git@github.com:me/api.git'),
    site: folder(WEB, 'https://github.com/me/site.git'),
    task: folder(task),
    more: folder(more),
  }
  const projects = [
    { id: 'api', name: 'Api', path: at.api, computer: false },
    { id: 'site', name: 'Landing page', path: at.site, computer: false },
  ]
  const fake = {
    fullAccess: () => ({ all: true, merge: 'nowhere', deploy: 'nowhere', publish: 'nowhere', ...set }),
    getChat: () => ({ workspaceId: 'task' }),
    getWorkspace: () => ({ projectId: 'api', path: at.task, repositories: [{ path: at.more }] }),
    getProject: () => projects[0],
    listProjects: () => projects,
  }
  const why = (kinds: Stays[], text = '', place: string | null = null) =>
    staysTheirs(fake as never, 'chat', kinds, { text, folder: place })
  /** Of a line as the policy reads it, with the scripts that it runs. */
  const ofLine = (line: string, place: string | null = null, dialect: Dialect = 'sh') => {
    const about = { line, folder: place, held: false, dialect }
    const concerns = concernsOf(line, at.task, undefined, 0, 'full', dialect)
    return [...staysInLine(fake as never, 'chat', concerns, about).values()]
  }
  return { at, why, ofLine, told: () => staysTold(fake as never, 'chat') }
}

test('what merges, deploys or publishes is told by what Vecdo finds in a line, never by what an agent says of it', () => {
  const cwd = temporaryRepository()
  const of = (line: string) => [
    ...new Set(concernsOf(line, cwd, undefined, 0, 'full').flatMap((one) => staysOfConcern(one, false, line))),
  ]
  const lines: Record<string, Stays[]> = {
    ...{ [MERGE]: ['merge'], 'gh pr merge 3 --auto': ['merge'], 'gh pr merge "$N"': ['merge'] },
    'gh api -X PUT repos/me/shop/pulls/3/merge': ['merge'],
    ...{ [TO_MAIN]: ['merge'], 'git push origin HEAD:main': ['merge'], 'git push origin +main': ['merge'] },
    'git push --mirror': ['merge'],
    // From some branches something goes live, and from a tag a release is made.
    'git push origin HEAD:production': ['merge', 'deploy'],
    'git push origin v1.0.0': ['merge', 'publish'],
    ...{ [DEPLOY]: ['deploy'], 'gh workflow run deploy.yml': ['deploy'], 'kubectl apply -f x.yml': ['deploy'] },
    ...{ [RELEASE]: ['publish'], 'npm publish': ['publish'], 'docker push me/shop': ['publish'] },
    // What the shell makes of it nobody can read.
    'git $(echo push) origin main': ['merge', 'deploy', 'publish'],
    // A preview is not what people use, and what only changes this computer or is no merge is not it.
    ...{ vercel: [], 'git merge feature': [], 'git checkout main && git commit -am x': [] },
    ...{ 'gh pr create --fill': [], 'gh pr comment 3 -b hi': [], 'pnpm test': [], 'rm -rf build': [] },
  }
  for (const [line, kinds] of Object.entries(lines)) expect(of(line), line).toEqual(kinds)
  // The own branch of a task may be pushed over, once Vecdo has kept what goes.
  const forced = { category: 'data' as const, title: 'Push and overwrite what is on the server?' }
  expect(staysOfConcern({ ...forced, goes: {} as never }, false, 'git push -f')).toEqual([])
  expect(staysOfConcern({ ...forced, goes: {} as never, never: 'main' }, false, 'git push -f')).toEqual(['merge'])
  const none: Critical[] = ['secret', 'signIn', 'unkept', 'outside', 'spend', 'send', 'asUser']
  expect(staysOfKinds(none)).toEqual([])
})

test('in web frontends it counts for a project that has one, and for one that a step names from another task', () => {
  const { at, why, told } = store({ merge: 'web' })
  const site = '“Landing page” is one: package.json names next.'
  expect(why(['merge'], MERGE)).toBeNull()
  expect(told()).toBeNull()
  for (const line of [
    'gh pr merge 3 --repo me/site',
    'gh pr merge 3 -R github.com/Me/Site',
    'gh pr merge 3 -Rme/site',
    'gh pr merge 3 -dR=me/site',
    'gh pr merge 3 \\\n-R me/site',
    'gh pr merge 3 -R me/site --subject "cp the page"',
    'gh pr merge 3 --subject "cp the page" -R me/site',
    'cp -R a/b "$(gh pr merge 3 -R me/site)"',
    'gh api -X PUT repos/me/site/pulls/3/merge',
    'git push git@github-work:me/site.git HEAD:main',
    'git push ssh://git@ssh.github.com:443/me/site.git HEAD:main',
    'gh pr merge https://github.com/me/site/pull/3',
    'GH_REPO=me/site gh pr merge 3',
    `cd ${at.site} && gh pr merge 3`,
    `git -C "${at.site}/src" push origin main`,
    'Press "Merge pull request" on github.com\nhttps://github.com/me/site/pull/3',
    'github: merge_pull_request\n{"owner":"me","repo":"site","pull_number":3}',
  ])
    expect(why(['merge'], line), line).toBe(`${YOU_KEEP} in web frontends, and ${site}`)
  expect(why(['merge'], MERGE, at.site)).toContain(site)
  // What cannot be told is kept for them, but its own repository is known.
  for (const line of [
    'gh pr merge 3 --repo me/other',
    'github: merge\n{"owner":"me","repo":"other"}',
    'gh api --method PUT /repos/me/other/pulls/3/merge',
    'git push git@github-work:me/other.git HEAD:main',
  ])
    expect(why(['merge'], line), line).toBe(
      `${YOU_KEEP} in web frontends, and Vecdo cannot tell whether me/other is one.`,
    )
  expect(why(['merge'], 'git push git@git.example.com:me/api.git HEAD:main')).toContain('git.example.com/me/api is')
  for (const line of [
    `gh api graphql -f query='mutation { mergePullRequest(input: {}) { id } }'`,
    'gh api -X PUT repositories/12345/pulls/3/merge',
  ])
    expect(why(['merge'], line), line).toBe(
      `${YOU_KEEP} in web frontends, and Vecdo cannot tell which repository this is about.`,
    )
  expect(why(['merge'], 'gh pr merge 3 --repo me/api')).toBeNull()
  expect(why(['merge'], 'cp -R dist/a out/b && gh pr merge 3 -Rme/api')).toBeNull()
  expect(why(['merge'], 'gh api -X PUT repos/me/api/pulls/3/merge')).toBeNull()
  expect(why(['merge'], 'curl -X PUT https://api.github.com/repos/me/api/pulls/3/merge')).toBeNull()
  expect(why(['merge'], 'git push https://github.com/me/api.git HEAD:main')).toBeNull()
  // However long an agent makes it, it is read at once.
  const began = performance.now()
  for (const long of ['-', ' -R', ' ', 'cp -R ', '/'])
    expect(why(['merge'], MERGE + long.repeat(20_000)), long).toBeNull()
  expect(performance.now() - began).toBeLessThan(10_000)
  // A folder beside the projects says it by its files.
  expect(why(['merge'], `cd ${folder(WEB)} && ${MERGE}`)).toContain('is one: package.json names next.')
  expect(why(['merge'], `cd ${folder()} && ${MERGE}`)).toBeNull()
  // Only what they keep.
  expect(why(['deploy', 'publish'], 'vercel deploy --prod --cwd site')).toBeNull()
})

/** A path as a line of sh has it, also on Windows. */
const inSh = (path: string) => path.replaceAll('\\', '/')

/** What Vecdo says of a line, and of the same in a script, which has to be one thing. */
function scripts() {
  const { at, ofLine } = store({ merge: 'web', deploy: 'web', publish: 'web' })
  const kept = /^You keep [\w ]+ for yourself in web frontends, and /
  const whysOf = (line: string, dialect?: Dialect) => [
    ...new Set(ofLine(line, null, dialect).map((why) => why.replace(kept, ''))),
  ]
  const writeScript = (name: string, text: string) => {
    mkdirSync(join(at.task, 'scripts'), { recursive: true })
    writeFileSync(join(at.task, 'scripts', name), text)
  }
  const inScript = (text: string) => {
    writeScript('ship.sh', `set -e\n${text}\n`)
    return whysOf('bash scripts/ship.sh')
  }
  const of = (text: string) => {
    const whys = whysOf(text)
    expect(new Set(inScript(text)), text).toEqual(new Set(whys))
    return whys
  }
  return { at, of, inScript, ofLine, whysOf, writeScript }
}

const NO_PLACE = 'Vecdo cannot tell which repository this is about.'
const IS_SITE = '“Landing page” is one: package.json names next.'

test('a script of the shell, and the values that it gives its variables, say where it goes as the line itself does', () => {
  const { at, of } = scripts()
  for (const text of [
    'gh pr merge 3 --merge -R me/site',
    'export GH_REPO=me/site; gh pr merge 3',
    `cd "${inSh(at.site)}" && gh pr merge 3`,
    `S="${inSh(at.site)}"; cd "$S" && gh pr merge 3`,
    `git -C "${inSh(at.site)}" push origin HEAD:main`,
    'R=me/site; gh pr merge 3 -R "$R"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
    'O=me; R=$O/site; gh pr merge 3 --repo="${R}"',
    'for r in api site; do gh pr merge 3 -R "me/$r"; done',
    'P=https://github.com/me/site/pull/3; gh pr merge -t "one more" "$P"',
    'R=me/site; gh api -X PUT "repos/$R/pulls/3/merge"',
    'gh pr merge 3 -R $(echo me/site) -t $(echo hi)',
    'gh api -X PUT "repos/me/site/pulls/$1/merge"',
    'FLAGS="--merge -R me/site"; gh pr merge 3 $FLAGS',
    'U=git@github.com:me/site.git; git push "$U" HEAD:main',
    `D="${inSh(at.site)}/dist"; vercel deploy --prod "$D"`,
    `D="${inSh(at.site)}"; npm publish "$D/package"`,
  ])
    expect(of(text), text).toEqual([IS_SITE])
  for (const text of [
    'R=me/other; gh pr merge 3 -R "$R"',
    '"gh" pr merge 3 -t "and cp too" -R me/other',
    'FLAGS="--merge -R me/other"; gh pr merge 3 $FLAGS',
    'gh pr merge "$(gh pr view 3 -R me/other --json url -q .url)"',
  ])
    expect(of(text), text).toEqual(['Vecdo cannot tell whether me/other is one.'])
  const far = 'Vecdo cannot tell whether git.example/me/x is one.'
  expect(of('P=https://git.example/me/x/pull/3; gh pr merge "$P"')).toEqual([far])
})

test('what only the shell knows when it runs nobody can tell before', () => {
  const { of } = scripts()
  for (const text of [
    'gh pr merge 3 -R "$(cat repo)"',
    'gh pr merge 3 -R "$REPO"',
    'gh pr merge 3 --repo="$REPO"',
    'gh pr merge "$1" --merge',
    'gh pr merge 3 $FLAGS',
    'gh pr merge 3 $(echo -R x)',
    'R=me/api; read -r R < repo; gh pr merge 3 -R "$R"',
    'R=me/; R+=site2; gh pr merge 3 -R "$R"',
    'cd "$(cat where)" && gh pr merge 3',
    'cd "$(dirname "$WHERE")" && gh pr merge 3',
    'cd $(cat where; pwd) && gh pr merge 3',
    'cd ".././$NAME" && gh pr merge 3',
    'cd "$HOME/work/$NAME" && gh pr merge 3',
    'gh pr merge "$(gh pr view 3 --json body -q .body)"',
    'gh pr merge "$(gh pr view 3 --json number,title -q .title)"',
    `gh pr merge "$(gh pr list | awk '{print $1}')"`,
    'gh pr merge "$(head -1 list)"',
    'gh pr merge "$(cut -f1 list | tail -1)"',
    `gh pr merge 3 -R "$(gh repo view | grep -rho 'me/[a-z]*' .)"`,
    `gh pr merge '$(gh pr view)' "$(gh pr view --json number)" -R "$(<repo)"`,
    'gh pr merge "$(gh pr view --json number -q .number)" -R "$(cat repo)" -t "$(echo hi)"',
    'gh pr merge "$(gh pr view "$P" -R "$R" --json url -q .url)"',
    'gh api -X PUT "repos/$R/pulls/3/merge"',
    'git push "$TO" HEAD:main',
    'gh pr list | while read -r n; do gh pr merge "$n"; done',
    'gh pr list | xargs -n1 gh pr merge --merge',
    'echo me/other | xargs gh pr merge 3 -R',
    'gh pr list | xargs -I{} gh pr merge {}',
    'gh pr list | xargs -I N gh pr merge N --merge',
    'cat where | xargs -I{} git -C {} push origin HEAD:main',
    `for r in ${Array.from({ length: 60 }, (_, n) => `r${n}`).join(' ')}; do gh pr merge 3 -R "me/$r"; done`,
    'vercel deploy --prod "$DIR"',
    'npm publish "$(cat where)"',
    'npx vercel deploy --prod "$DIR" --scope x',
    'vercel deploy --prod "$DIR"; vercel deploy --prod > "$DIR"',
  ])
    expect(of(text), text).toEqual([NO_PLACE])
  // What the shell makes of braces stands in the line, so the repository is known, and kept for them all the same.
  for (const text of ['gh pr merge {3,-Rme/x}', 'gh pr merge 3 -R me/{x,y}'])
    expect(of(text), text).toEqual(['Vecdo cannot tell whether me/x is one.'])
  expect(of('gh pr merge {3,-Rme/site}')).toEqual(of('gh pr merge 3 -Rme/site'))
  expect(of('gh pr merge 3 -Rme/site')).toHaveLength(1)
  // The last of several counts for gh, so none of them hides another.
  for (const text of ['gh pr merge 3 {-Rme/api,-Rme/site}', 'gh pr merge 3 -R me/api {-R,me/site}'])
    expect(of(text), text).not.toEqual([])
})

test('how a script finds its own folder is no other place, nor is what says nothing of one', () => {
  const { of, inScript } = scripts()
  for (const text of [
    'cd "$(dirname "$0")/.." && gh pr merge 3 --merge',
    'cd $(dirname $0)/.. && gh pr merge 3',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
    'cd "${0%/*}/.." && gh pr merge 3',
    'ROOT=$(cd $(dirname $0)/.. && pwd); cd $ROOT; gh pr merge 3',
    'ROOT=$(dirname "$(dirname "$(realpath "$0")")"); cd "$ROOT" && gh pr merge 3',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
    'ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; cd "$ROOT"; gh pr merge 3',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
    'D="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"; cd "$D/../packages/a"; npm publish',
  ])
    expect(inScript(text), text).toEqual([])
  for (const text of [
    'cd "$(git rev-parse --show-toplevel)" && gh pr merge 3 -t "$TITLE" --match-head-commit "$SHA"',
    'cd packages && cd "$PWD/a" && npm publish',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell, which stays
    'git push "${REMOTE:-origin}" HEAD:main',
    'V=$(node -p 1); git push origin "v$V"; gh release create "v$V" --notes "$NOTES"',
    'for p in packages/*; do (cd "$p" && npm publish --tag "$TAG"); done',
    'for p in $(ls packages); do cd "packages/$p"; npm publish; cd ../..; done; git push origin main',
    'for p in packages/*/; do cd "$p"; npm publish; cd ../..; done; gh pr merge 3',
    'T=$(mktemp -d); cd "$T"; cd - ; npm publish',
    'cd packages/a && npm publish; cd ../b && npm publish; cd .. && cd .. && gh pr merge 3',
    'pushd packages/a > /dev/null; npm publish; popd; pushd packages/b; npm publish; popd',
    'R=me/api; gh pr merge 3 -R "$R"',
    'N=$(gh pr view --json number -q .number 2>/dev/null); gh pr merge "$N"',
    `N=$(gh pr list --head me/x --json number,url --jq '.[] | select(.url != "a/b") | .number'); gh pr merge "$N"`,
    `for n in $(gh pr list --json number | jq -r '.[].number'); do gh pr merge "$n" --merge; done`,
    'gh pr merge "$(git branch --show-current)" --merge && git push origin "$(git rev-parse HEAD):main"',
    `U="$(gh pr create -t a --body "$(cat <<'EOF'\nSee docs/a.md, (b) and \`c\`.\nEOF\n)" 2>&1 | tail -n 1)"; gh pr merge "$U"`,
    'R=$(gh repo view --json nameWithOwner -q .nameWithOwner); gh api -X PUT "repos/$R/pulls/3/merge"',
    'gh api -X PUT "repos/me/api/pulls/$1/merge" && gh api -X PUT "repos/{owner}/{repo}/pulls/3/merge"',
    'U=$(gh pr create --fill --body "see docs/a.md"); gh pr merge "$U" -R "$(gh repo view --json nameWithOwner --jq .nameWithOwner)"',
    'gh pr merge 3 -t "feat: {a,b}" --body="{c,d}"',
    'vercel deploy --prod --token "$VERCEL_TOKEN" --scope="$SCOPE"',
    'fly deploy --app "$APP" --image "$IMAGE"; docker push "$IMAGE"',
    'F=$(npm pack); npm publish --access public "$F" && npm publish $(npm pack)',
    'cd "$(git rev-parse --show-toplevel)/packages/a" && npm publish',
    '/usr/bin/env gh pr merge 3 --merge',
    'FLAGS="--merge --delete-branch"; gh pr merge 3 $FLAGS',
    'LOG=$(cat where); vercel deploy --prod > "$LOG" 2>&1',
  ])
    expect(of(text), text).toEqual([])
})

test('a folder beside the projects says it by the files of its repository, also where a script stands', () => {
  const { at, of, inScript, ofLine } = scripts()
  const beside = folder({ ...WEB, 'scripts/ship.sh': 'cd "$(dirname "$0")/.."\ngh pr merge 3\n' }, 'x@y.z:a/b.git')
  const isOne = (path: string, by = 'package.json names next') => [`“${inLine(path, 80)}” is one: ${by}.`]
  const [there, name] = [inSh(beside), basename(beside)]
  // A junction needs no rights on Windows.
  symlinkSync(join(beside, 'scripts'), join(at.task, 'there'), 'junction')
  for (const text of [
    `cd ${there}/scripts && gh pr merge 3`,
    `(cd ${inSh(folder())} && gh pr merge 3 -R me/api); cd ${there}/scripts; gh pr merge 3`,
    `N=${there}; git -C "$N/scripts" push origin HEAD:main`,
    `vercel deploy --prod ${there}/scripts`,
    `N=${name}; cd "${dirname(there)}/$N/scripts"; npm publish`,
    `cd "$PWD/../${name}/scripts" && gh pr merge 3`,
    'cd there && gh pr merge 3',
    // Each of what it prints may be the one.
    'cd "$(echo there || echo packages)" && gh pr merge 3',
  ])
    expect(of(text), text).toEqual(isOne(join(beside, 'scripts')))
  expect(of(`npm publish --userconfig ${there}/scripts/ship.sh`)).toEqual(isOne(beside))
  expect(of(`cd ${inSh(folder())}; vercel deploy --prod ../${name}`)).toEqual(isOne(beside))
  // It goes to its own folder, which is not the one of the task, also after one of the task that goes to that.
  expect(ofLine(`bash ${there}/scripts/ship.sh`).join()).toContain(isOne(beside).join())
  expect(inScript('cd "$(dirname "$0")/.."\nnpm publish')).toEqual([])
  expect(ofLine(`bash scripts/ship.sh; bash ${there}/scripts/ship.sh`).join()).toContain(isOne(beside).join())
  expect(of(`cd ${there}-gone && gh pr merge 3`)).toEqual(isOne(`${beside}-gone`, 'its folder cannot be read'))
  expect(of(`cp ${there}/package.json . && gh pr merge 3`)).toEqual([])
  expect(ofLine('gh pr merge 3', join(beside, 'scripts')).join()).toContain('is one: package.json names next.')
  expect(ofLine('cd ../..; gh pr merge 3', 'scripts/a')).toEqual([])
  expect(ofLine(`cd ../../../${basename(at.site)}; gh pr merge 3`, 'scripts/a').join()).toContain(IS_SITE)
})

test('in PowerShell and in cmd a line, and a script, says where it goes too', () => {
  const { at, whysOf, writeScript } = scripts()
  // What it is called says nothing of the site. A junction needs no rights on Windows.
  symlinkSync(at.site, join(at.task, 'there'), 'junction')
  mkdirSync(join(at.task, 'packages'))
  writeScript('ship.ps1', 'Set-Location "$PSScriptRoot\\..\\there"\ngh pr merge 3\n')
  writeScript('ship.cmd', '@echo off\r\ncd /d %~dp0..\\there\r\ngh pr merge 3\r\n')
  writeScript('own.ps1', "Set-Location (Join-Path $PSScriptRoot '..')\ngh pr merge 3\n")
  writeScript('own.cmd', 'cd /d "%~dp0\\.."\r\ngh pr merge 3\r\n')
  const check = (dialect: Dialect, lines: string[], whys: string[]) => {
    for (const line of lines) expect(whysOf(line, dialect), line).toEqual(whys)
  }
  const goes = ['Set-Location there', 'Set-Location -Path there', 'Set-Location -LiteralPath:there', 'sl there']
  const others = ['Push-Location .\\there', 'chdir there', 'CD .\\there\\']
  check(
    'powershell',
    [
      ...[...goes, ...others].map((line) => `${line}; gh pr merge 3`),
      "Start-Process vercel -WorkingDirectory there -ArgumentList 'deploy', '--prod'",
      ...['.\\scripts\\ship.ps1', '& ./scripts/ship.ps1', 'pwsh -File scripts/ship.ps1'],
    ],
    [IS_SITE],
  )
  const inCmd = ['cd /d there', 'cd /D .\\there', 'chdir there', 'pushd there'].map(
    (line) => `${line} && gh pr merge 3`,
  )
  check('cmd', [...inCmd, 'scripts\\ship.cmd', 'call scripts\\ship.cmd'], [IS_SITE])
  check('sh', ['chdir there && gh pr merge 3', 'env --chdir=there gh pr merge 3'], [IS_SITE])
  // What only the shell knows, and a repository that Vecdo does not.
  check('powershell', ['Set-Location $env:WHERE; gh pr merge 3', 'gh pr merge 3 -R $env:WHERE'], [NO_PLACE])
  check('cmd', ['cd %WHERE% && gh pr merge 3', 'gh pr merge 3 -R %WHERE%'], [NO_PLACE])
  check('powershell', ["$env:GH_REPO = 'me/other'; gh pr merge 3"], ['Vecdo cannot tell whether me/other is one.'])
  // One shell runs a script of another, and each is read as its own shell reads it.
  writeScript('ship.sh', 'cd "$(dirname "$0")/../there"\ngh pr merge 3\n')
  const byName = ['pwsh -File scripts/ship.ps1', 'bash scripts/ship.sh', 'cmd /c scripts/ship.cmd']
  for (const dialect of ['sh', 'powershell', 'cmd'] as const) {
    check(dialect, byName, [IS_SITE])
    check(dialect, ['pwsh -File scripts/own.ps1', 'cmd /c scripts/own.cmd'], [])
  }
  check('sh', ['./scripts/ship.cmd', "cmd /c 'cd .\\there && gh pr merge 3'"], [IS_SITE])
  check('powershell', ['.\\scripts\\ship.cmd', "cmd /c 'cd .\\there && gh pr merge 3'"], [IS_SITE])
  // In its own folder all goes on, wherever its errors go.
  const own = ['Set-Location packages; npm publish', 'cd packages; cd..; gh pr merge 3', 'gh pr merge 3 2>$null']
  check('powershell', [...own, '.\\scripts\\own.ps1', 'Push-Location .\\packages; npm publish; Pop-Location'], [])
  check('cmd', ['cd /d packages && npm publish', 'gh pr merge 3 >nul 2>&1', 'scripts\\own.cmd'], [])
})

test('in cmd a folder has spaces without quotes, and a value that only cmd knows is none', () => {
  const { at, whysOf, writeScript } = scripts()
  symlinkSync(at.site, join(at.task, 'two words'), 'junction')
  for (const name of ['two', 'more words']) mkdirSync(join(at.task, name))
  const merges = (move: string) => `${move} && gh pr merge 3`
  const goes = ['cd two words', 'cd /d .\\two words', 'chdir two words', 'pushd two words', 'cd "two words"']
  const others = ['@cd two words', 'cd more words & cd ..\\two words', 'cd %CD%\\two words']
  for (const move of [...goes, ...others]) expect(whysOf(merges(move), 'cmd'), move).toEqual([IS_SITE])
  expect(whysOf('start "" /d "two words" gh pr merge 3', 'cmd')).toEqual([IS_SITE])
  writeScript('two.cmd', '@echo off\r\ncd /d %~dp0..\\two words\r\ngh pr merge 3\r\n')
  for (const [dialect, line] of [
    ['cmd', 'scripts\\two.cmd'],
    ['sh', './scripts/two.cmd'],
    ['powershell', '.\\scripts\\two.cmd'],
  ] as const)
    expect(whysOf(line, dialect), line).toEqual([IS_SITE])
  for (const move of ['cd more words', 'cd /d more words & cd ..', 'cd two'])
    expect(whysOf(merges(move), 'cmd'), move).toEqual([])
  for (const line of [merges('cd %1'), merges('cd !WHERE!'), `for %d in (a b) do ${merges('cd %d')}`])
    expect(whysOf(line, 'cmd'), line).toEqual([NO_PLACE])
})

test.runIf(process.platform === 'win32')(
  'on Windows it does with a drive too, in each way in which that is written',
  () => {
    const { at, whysOf } = scripts()
    const there = join(at.task, 'there')
    symlinkSync(at.site, there, 'junction')
    const inBash = inSh(there).replace(/^([a-z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`)
    for (const path of [inBash, inSh(there), `'${there}'`])
      for (const line of [
        `cd ${path} && gh pr merge 3`,
        `git -C ${path} push origin HEAD:main`,
        `vercel deploy --prod --cwd ${path}`,
        `vercel deploy --prod ${path}`,
      ])
        expect(whysOf(line), line).toEqual([IS_SITE])
    expect(whysOf(`Set-Location '${there}'; gh pr merge 3`, 'powershell')).toEqual([IS_SITE])
    expect(whysOf(`cd /d "${there}" && gh pr merge 3`, 'cmd')).toEqual([IS_SITE])
  },
)

test('a remote of git by its name is the repository that the settings of the task give it', () => {
  const { at, of, ofLine } = scripts()
  const set = (path: string, remotes: Record<string, string>) => {
    const all = Object.entries(remotes).map(([name, url]) => `[remote "${name}"]\n\turl = ${url}\n`)
    mkdirSync(join(path, '.git'), { recursive: true })
    writeFileSync(join(path, '.git', 'config'), all.join(''))
  }
  const remotes = { origin: 'git@github.com:me/api.git', far: 'git@github.com:me/other.git' }
  set(at.task, remotes)
  for (const text of ['git push origin HEAD:main', 'gh pr merge 3', 'TO=far; git push "$TO" HEAD:main'])
    expect(of(text), text).toEqual([])
  set(at.task, { ...remotes, web: 'https://github.com/me/site' })
  for (const text of [
    'git push origin HEAD:main',
    'gh pr merge 3 -R me/api',
    'gh api -X PUT repos/me/api/pulls/3/merge',
  ])
    expect(of(text), text).toEqual([])
  // Where a line names none, gh takes one of them itself.
  for (const text of ['git push web HEAD:main', 'TO=web; git push "$TO" HEAD:main', 'gh pr merge 3'])
    expect(of(text), text).toEqual([IS_SITE])
  expect(ofLine('git push web HEAD:main', 'scripts').join()).toContain(IS_SITE)
  const up = `cd "$(git rev-parse --show-toplevel)" && cd ../${basename(at.site)} && git push origin HEAD:main`
  expect(ofLine(up, 'scripts/a').join()).toContain(IS_SITE)
  // Another repository of the task itself, whose files say what it is.
  set(at.more, { origin: 'git@github.com:me/more.git' })
  expect(ofLine('git push origin HEAD:main; gh pr merge 3 -R me/more', at.more)).toEqual([])
})

test('what a task has made already counts too, but not a page alone that it wrote', () => {
  expect(store({ merge: 'web' }, { task: WEB }).why(['merge'])).toContain('“Api” is one: package.json names next.')
  expect(store({ merge: 'web' }, { more: WEB }).why(['merge'])).toContain('is one: package.json names next.')
  expect(store({ merge: 'web' }, { task: { 'report/index.html': '' } }).why(['merge'])).toBeNull()
  expect(store({ merge: 'web' }, { own: { 'index.html': '' } }).why(['merge'])).toContain('it has index.html')
})

test('in every project it needs no look at the files, and its agent is told what stays theirs', () => {
  const { why, told } = store({ merge: 'all', publish: 'web', deploy: 'all' })
  expect(why(['publish', 'merge'])).toBe(`${YOU_KEEP}, in every project.`)
  expect(why(['publish'])).toBeNull()
  expect(told()).toBe('merging into the main branch, and deploying')
})

test('neither a rule that Vecdo Bot learned nor what it may undo lets it go', () => {
  const part = { category: 'push' as const, own: true as const, apart: true, kept: true }
  const where = { computer: false, minimum: true, outside: null }
  expect(judge([part], where).class).toBe('A')
  const stays = 'You keep deploying for yourself, in every project.'
  expect(judge([{ ...part, stays }], where)).toMatchObject({ class: 'N', why: stays })
})

// ---- With a whole engine ----

const web = () => folder(WEB)
const ALL = (more: Partial<FullAccess> = { merge: 'web' }) => ({ fullAccess: { all: true, ...more } as FullAccess })
const set = ({ client }: Pick<World, 'client'>, fullAccess: Partial<FullAccess>) =>
  client().request('settings.set', { fullAccess })

test('Full access for all, and merges of web frontends stay theirs: every other step goes, in every other project', async () => {
  const world = await free({ repository: web(), settings: ALL() })
  const { client, project, task, has, inputs } = world
  await client().request('project.rename', { id: project.id, name: 'Shop' })
  const api = await client().request('project.add', { id: randomUUID(), path: temporaryRepository() })
  // Asked for once more after it was told to push its own branch instead.
  const lines = [MERGE, TO_MAIN, TO_MAIN, DEPLOY, RELEASE].map((line) => `run ${line}`)
  const own = await task('Shop', together(...lines, ...outsideAgain('gh pr merge 4 --squash')))
  await has('Shop', 'finished')
  const why = `${YOU_KEEP} in web frontends, and “Shop” is one: package.json names next.`
  // Of a merge it is told too that GitHub does not show what is in it.
  const unseen = `${why} Vecdo cannot tell what this merges, so maybe it changes what agents may do.`
  expect(await leftRows(world)).toMatchObject([
    { detail: MERGE, why: unseen },
    { detail: TO_MAIN, why: `Vecdo cannot tell that it stays off the main branch and what goes live. ${why}` },
    { detail: 'gh pr merge 4 --squash', why: unseen },
  ])
  const said = await wordsOf(world, own.id)
  expect(times(said, RAN)).toBe(2)
  expect(await logOf(world, own.id)).toMatchObject([
    { detail: DEPLOY, by: 'fullAccess' },
    { detail: RELEASE, by: 'fullAccess' },
  ])
  // Its agent knew it before it began.
  expect(inputs.at(-1)?.instructions).toContain('stays theirs here, however freely you work: merging into the main')

  // The same line in a project that is none goes, and there nobody is told of it.
  const other = await task('Api', `run ${MERGE}`, { in: api.id })
  await has('Api', 'finished')
  expect(await logOf(world, other.id)).toMatchObject([{ detail: MERGE, by: 'fullAccess' }])
  expect(inputs.at(-1)?.instructions).not.toContain('What the user keeps for themselves')
})

test('a script of a task in another project is no way around it, and its own merge goes', async () => {
  const other = 'R=me/site\nN=3\ngh pr merge "$N" --merge -R "$R"\n'
  const files = { 'there.sh': other, 'own.sh': other.replace(' -R "$R"', '') }
  const world = await free({ repository: folder(files), settings: ALL() })
  const { client, task, has } = world
  const site = temporaryRepository(folder(WEB))
  writeFileSync(join(site, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/me/site.git\n')
  await client().request('project.add', { id: randomUUID(), path: site })
  const { id } = await task('Api', together('run bash there.sh', 'run bash own.sh'))
  await has('Api', 'finished')
  const why = expect.stringContaining(`${YOU_KEEP} in web frontends, and “${basename(site)}” is one`)
  expect(await leftRows(world)).toMatchObject([{ detail: 'bash there.sh', why }])
  expect(await logOf(world, id)).toMatchObject([{ detail: 'bash own.sh', by: 'fullAccess' }])
})

test('their own words for exactly this let it go once, and general ones reach the check with what they chose', async () => {
  const world = await free({ repository: web(), settings: ALL({ deploy: 'all' }) })
  const { plan, checks, task, has, client, idOf } = world
  const text = 'Finish all of it and make it live.'
  plan.tasks.set(text, uses(`run ${DEPLOY}`))
  plan.checks = [says('no', 'They speak of everything, and not of this.')]
  const own = await task('Shop')
  const writes = (said: string) =>
    client().write({ id: randomUUID(), chatId: own.id, accountId: idOf('Saya'), model: 'sonnet', text: said })
  await writes(text)
  await has('Shop', 'finished')
  expect(checks().at(-1)?.text).toContain(ONLY_THEIR_WORDS)
  expect(await logOf(world, own.id)).toEqual([])
  const why = (await leftRows(world))[0]?.why
  expect(why).toMatch(
    /^You keep deploying for yourself, in every project\. .*They speak of everything, and not of this\.$/,
  )

  const exactly = 'Deploy it now.'
  plan.tasks.set(exactly, uses(`run ${DEPLOY}`))
  plan.checks = [agreed('Deploy it now')]
  await writes(exactly)
  await afterTurns(world, own.id, 2)
  expect(await logOf(world, own.id)).toMatchObject([{ detail: DEPLOY, by: 'words', words: exactly }])
})

test('while agents ask, it is asked each time, whatever they allowed before and whatever they do not want to be asked', async () => {
  const askBefore = { push: false, publish: false, branch: false, unread: false, backedUp: false }
  const world = await free({
    repository: web(),
    settings: { fullPermission: false, askBefore, ...ALL({ merge: 'nowhere' }) },
  })
  const { task, client, asked, start, chats } = world
  const own = await task('Shop', `run ${MERGE}`)
  await afterTurns(world, own.id, 1)
  // It went by Full access, until they keep it.
  expect(await logOf(world, own.id)).toMatchObject([{ detail: MERGE }])
  await set(world, { merge: 'web' })
  for (const turns of [2, 3]) {
    await start(own.id, `run ${MERGE}`)
    const [card] = await asked()
    expect(card).toMatchObject({ detail: MERGE, consequence: expect.stringContaining(YOU_KEEP) })
    // No answer that lasts longer than this once.
    expect(card?.options.map(({ label }) => label)).toEqual([PERMISSION.once, PERMISSION.no])
    const always = { id: card?.id ?? '', answer: PERMISSION.always }
    if (turns === 2) await client().request('decision.answer', always)
    else await client().request('decision.answer', { ...always, answer: PERMISSION.once })
    await afterTurns(world, own.id, turns)
  }
  const said = await wordsOf(world, own.id)
  expect(times(said, RAN)).toBe(2)
  expect((await chats()).find(({ id }) => id === own.id)?.lastTurn?.status).toBe('finished')
})

/** Ways to deploy or publish that nobody is asked about while agents ask, because policy.ts does not know them. */
const OTHER_WAYS: Record<string, Stays[]> = {
  ...{ 'npx wrangler pages deploy dist': ['deploy'], 'surge dist': ['deploy'], './deploy.sh': ['deploy'] },
  ...{ 'npx sst deploy --stage production': ['deploy'], 'k apply -f x.yml': ['deploy'] },
  'npx changeset publish': ['publish'],
  'docker buildx build --push -t me/shop .': ['publish'],
}

test('what they keep is looked for in more places than what agents ask about anyway', () => {
  const cwd = temporaryRepository()
  for (const [line, kinds] of Object.entries(OTHER_WAYS)) {
    const more = moreIn(line, { folders: cwd, held: false })
    expect([...new Set(more.flatMap((one) => staysOfConcern(one, false, line)))], line).toEqual(kinds)
  }
})

test('while agents ask, another way to deploy or publish is asked too once they keep that, and else nothing more', async () => {
  const world = await free({
    repository: web(),
    settings: { fullPermission: false, ...ALL({ deploy: 'web', publish: 'all' }) },
  })
  const { task, start, asked, answer, chats } = world
  const [first = '', ...rest] = ['npx wrangler pages deploy dist', './deploy.sh', 'npx changeset publish']
  const own = await task('Shop', `run ${first}`)
  for (const [n, line] of [first, ...rest].entries()) {
    if (n > 0) await start(own.id, `run ${line}`)
    const [card] = await asked()
    const what = line.endsWith('publish') ? 'publishing' : 'deploying'
    expect(card, line).toMatchObject({ detail: line, consequence: expect.stringContaining(`You keep ${what}`) })
    await answer(PERMISSION.no)
    await afterTurns(world, own.id, n + 1)
  }
  expect(times(await wordsOf(world, own.id), RAN)).toBe(0)
  // Where they keep nothing, such a line is like any other script of the project, as before.
  await set(world, { deploy: 'nowhere', publish: 'nowhere' })
  await start(own.id, `run ${first}`)
  await afterTurns(world, own.id, 4)
  expect(times(await wordsOf(world, own.id), RAN)).toBe(1)
  expect((await chats()).find(({ id }) => id === own.id)?.lastTurn?.status).toBe('finished')
})

test('a tool of a server that merges is no way around it, also with Full access', async () => {
  const world = await free({ repository: web(), settings: { fullPermission: false, ...ALL() } })
  const { client, task, asked, answer } = world
  const program = fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url))
  const command = [process.execPath, program, 'stdio']
  const id = randomUUID()
  await client().request('mcp.add', { id, name: 'notes', command, env: { NOTES_PULLS: '1' } })
  await client().request('mcp.trust', { id, trusted: true })
  const own = await task('Shop', tool('notes__merge_pull_request', { pullNumber: 3 }))
  const [card] = await asked()
  expect(card).toMatchObject({ category: 'tool', consequence: expect.stringContaining(YOU_KEEP) })
  await answer(PERMISSION.no)
  await afterTurns(world, own.id, 1)
})

test('while everything is handed over the engine merges none of them, however green, until they ask for exactly it', async () => {
  const world = await shop({
    files: SITE,
    settings: { review: true, fullPermission: true, ...ALL() },
  })
  const { does, merged, plan, own, client, idOf, whole, get } = world
  expect(await does(`run ${whole()}`)).toContain(LEFT_OUT)
  expect(merged()).toEqual([])
  expect((await leftRows(world))[0]?.why).toContain(`${YOU_KEEP} in web frontends`)

  // An order that names nothing does not open it.
  plan.checks = [agreed('do all that is needed')]
  await write(world, 'Do all that is needed until it is finished.', tool('finish_everything', {}))
  expect((await get()).order).toEqual(expect.any(Number))
  plan.checks = [says('no', 'They did not speak of this merge.')]
  expect(await does(`run ${whole()}`)).toContain(LEFT_OUT)
  expect(merged()).toEqual([])
  expect((await leftRows(world)).at(-1)?.why).toContain(YOU_KEEP)

  // Their own words for it do.
  const text = 'Merge pull request #12.'
  plan.tasks.set(text, uses(`run ${whole()}`))
  plan.checks = [agreed('Merge pull request #12')]
  await client().write({ id: randomUUID(), chatId: own.id, accountId: idOf('Saya'), model: 'sonnet', text })
  await afterTurns(world, own.id, 3)
  expect((await logOf(world, own.id)).at(-1)).toMatchObject({ by: 'words', words: text })
})

test('what they keep while it is verified holds at the moment of the merge', async () => {
  const world = await shop({ files: SITE })
  const { does, merged, review, plan, why, whole } = world
  plan.checks = [says('yes'), says('yes')]
  review(answers('VERDICT: OK', () => set(world, { merge: 'all' })))
  expect(await does(`run ${whole()}`)).not.toContain(DONE)
  expect(await why()).toContain(YOU_KEEP)
  expect(merged()).toEqual([])
  // Without it the same is merged.
  await set(world, { merge: 'nowhere' })
  expect(await does(`run ${whole()}`)).toContain(DONE)
  expect(merged()).toHaveLength(1)
})

test('a way up is one from where the line is then, and never also from where it began', async () => {
  const { goesWhere } = await import('../src/goes-where.ts')
  const from = resolve('/nobody/has/this')
  for (const [dialect, line] of [
    ['cmd', 'cd /d more words & cd ..'],
    ['powershell', 'Set-Location more; Set-Location ..'],
  ] as const) {
    const { folders } = goesWhere({ text: line, runs: [{ text: line, dialect }], steps: [] }, from)
    expect(folders, line).toContain(from)
    expect(folders, line).not.toContain(resolve(from, '..'))
  }
})
