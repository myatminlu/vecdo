import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fateOfLine } from '../src/full-permission.ts'
import { moreIn } from '../src/full-permission-lines.ts'
import { concernsOf, takingDatabases } from '../src/policy.ts'
import { isSecretPath } from '../src/secret-paths.ts'
import { temporaryRepository } from './helpers.ts'

// A word that is also the name of a program is not that program: a script of the project called render, a list of names
// to loop over, the text of a file that a line writes, or a pattern that it searches for. Each was refused with full
// permission as if it had deployed, sent or deleted something. Beside each stands what looks the same and does it.

/** The folder of a task, of which only its name counts here: nothing is in it to read. */
const cwd = join(tmpdir(), 'vecdo-task-of-names')

/** What becomes of a line with full permission: `runs`, `kept`, or the kind of what stays the user's. */
function fateIn(line: string, held = true): string {
  const { judged, starts } = takingDatabases(() => concernsOf(line, cwd, cwd, 0, held ? false : 'full', 'sh'))
  const all = [...judged.filter(({ told }) => !told), ...moreIn(line, { folders: cwd, folder: cwd, held, starts })]
  const fate = fateOfLine(all, held)
  return fate.does === 'critical' ? fate.kind : fate.does
}

/** What is asked about a line, beside what is only told. */
const titlesIn = (line: string, held = true): string[] => {
  const asked = concernsOf(line, cwd, cwd, 0, held ? false : 'full', 'sh').filter(({ told }) => !told)
  return [...new Set(asked.map(({ title }) => title))]
}

/** Each line with what becomes of it, so that a failure shows all of them that are otherwise. */
const stays = (lines: Readonly<Record<string, string>>) =>
  expect(Object.fromEntries(Object.keys(lines).map((line) => [line, fateIn(line)]))).toEqual(lines)
const runs = (lines: readonly string[]) => stays(Object.fromEntries(lines.map((line) => [line, 'runs'])))
const python = (code: string, reads = "<<'EOF'") => `python3 - ${reads}\n${code}\nEOF`

test('a script of the project is not the service whose name it has', () => {
  runs([
    'node samples/render.cjs samples/day.html "$TMPDIR/still" stills',
    'node animation/render.mjs stills 12 24',
    'cd samples && node ./render.cjs page.html stills && ls stills',
    'python3 tools/render.py scene.blend frames',
    'bun scripts/oci.ts list.json',
    'node scripts/convex.mjs hull.json',
    'deno run -A tools/surge.ts 12',
    'python3 modal.py images 3',
    // Words of other programs that draw or make a page.
    'npx remotion render src/index.ts out.mp4',
    'npx remotion still src/index.ts out.png',
    'quarto render report.qmd',
  ])
  stays({
    'node scripts/tool.mjs deploy': 'deploy',
    'node scripts/render.mjs deploy': 'deploy',
    'node node_modules/vercel/dist/index.js --prod': 'deploy',
    'node node_modules/.bin/render deploys create srv-1': 'deploy',
    'npx render deploys create srv-1': 'deploy',
    'render services restart srv-1': 'deploy',
    'gtimeout 60 render deploys create srv-1': 'deploy',
    'gtimeout 60 render restart srv-1': 'deploy',
    'deno run -A npm:surge dist shop.surge.sh': 'deploy',
    'php vendor/bin/dep deploy': 'deploy',
    // What reaches people, or costs money, stays asked by its name alone.
    'ruby scripts/mail.rb drafts/one.md': 'send',
    'node scripts/stripe.mjs refund ch_1': 'spend',
    // It draws on servers that cost money.
    'npx remotion lambda render abc': 'deploy',
    'npx remotion lambda sites create src/index.ts': 'deploy',
    'npx remotion cloudrun services deploy': 'deploy',
  })
})

test('a script that checks something is not what it checks', () => {
  runs([
    'pnpm -s check:deploy',
    'npm run check:deploy',
    'yarn verify:release',
    'bun run lint:publish',
    'for c in scope theme deploy; do pnpm -s check:$c > "$TMPDIR/$c.log"; done',
  ])
  stays({
    'npm run deploy': 'deploy',
    'pnpm deploy:check': 'deploy',
    'npm run test:deploy': 'deploy',
    'pnpm check:all release': 'runs',
    'yarn web:deploy': 'deploy',
    // There the first part is the name of a project, or of a file with tasks.
    'npx nx run check:deploy': 'deploy',
    'task check:deploy': 'deploy',
  })
})

test('the text of a header, of a format or of a pattern is no command', () => {
  runs([
    `curl -s -o /dev/null -w 'mail %{http_code}\\n' https://mail.shop.example/`,
    `curl -s -o /dev/null -w "http shop path: %{http_code}\\n" http://shop.example/shop`,
    `curl -sI -A 'mail checker' https://shop.example/`,
    'npm stage list shop --json --registry https://registry.npmjs.org/ 2>/dev/null',
    'npm trust list shop',
  ])
  stays({
    'npm stage publish shop': 'publish',
    'npm stage shop': 'publish',
    'npm trust github shop --file release.yml': 'publish',
    'mail -s hello a@shop.example < note.txt': 'send',
    'gtimeout 60 mail -s hello a@shop.example': 'send',
    'curl -X POST https://slack.com/api/chat.postMessage -d text=hello': 'send',
  })
})

test('the words of a list that a loop goes over are commands only where the loop runs them', () => {
  runs([
    'for s in api worker web portal mail; do echo "== $s"; tail -n 3 "logs/$s.log"; done',
    'for h in www app mail api; do dig +short "$h.shop.example"; done',
    'for h in mail auth staging; do curl -sI "https://$h.shop.example/" | head -1; done',
    'for n in render ship deploy; do grep -rn "$n" docs; done',
    'for f in surge near salt; do cat "docs/$f.md"; done',
    'select x in render ship; do echo "$x"; done',
  ])
  stays({
    'for t in np surge; do npx $t; done': 'publish',
    'for t in np surge; do $t; done': 'publish',
    'for t in np surge; do gtimeout 9 "$t"; done': 'publish',
    'for p in vercel netlify; do $p deploy --prod; done': 'deploy',
    'for c in "git push origin main"; do $c; done': 'main',
    'for c in "git push origin main"; do sh -c "$c"; done': 'main',
    'for t in surge; do gtimeout 9 $t dist shop.example; done': 'deploy',
    // The names go on, and what gets them may run them.
    'for t in np surge; do echo $t; done | xargs -n1 npx': 'publish',
    'for t in np surge; do echo "$t" >> list.txt; done; xargs -n1 npx < list.txt': 'publish',
    'for t in np surge; do echo "$t" | sh; done': 'publish',
    'for t in np surge; do x="$t"; npx $x; done': 'publish',
    'for t in np surge; do for x in "$t"; do npx $x; done; done': 'publish',
    'for t in np surge; do npx "$(echo $t)"; done': 'publish',
    'for t in np surge; do read x <<< "$t"; npx $x; done': 'publish',
    'for t in np surge; do set -- $t; npx "$1"; done': 'publish',
    'for t in np surge; do awk "BEGIN{system(\\"npx $t\\")}"; done': 'publish',
  })
})

test('the command of a program is what the loops and the variables of the line give it', () => {
  runs([
    'for c in status "log -1"; do git $c; done',
    'for c in sta; do for d in tus; do git "$c$d"; done; done',
    'for t in node python3; do command -v $t && $t --version; done',
    // The file that it writes is no command, nor is a script of the project whose name nobody can read to its end.
    'pnpm -s test > "$LOGS/test.log"',
    'pnpm -s check:$c > "$LOGS/$c.log"',
    'git -C web status > "$LOGS/$c.log"',
  ])
  stays({
    'for c in status push; do git $c origin main; done': 'main',
    'for c in pu; do git ${c}sh origin main; done': 'main',
    'for c in status; do c=push; git $c origin main; done': 'main',
    'for c in deploy; do pnpm $c; done': 'deploy',
    'for c in deploy scope; do pnpm web:$c; done': 'deploy',
    'pnpm deploy:$c': 'deploy',
    'for c in publish; do npm -s $c; done': 'publish',
    // Nobody can tell all that these may be.
    'for c in status "$X"; do git $c origin main; done': 'hidden',
    'for c in status *; do git $c origin main; done': 'hidden',
    'for c in {status,push}; do git $c origin main; done': 'hidden',
    'for c in "status #" push; do git $c origin main; done': 'hidden',
    'for c in $(cat list.txt); do git $c origin main; done': 'hidden',
    'for c in status; do read c; git $c origin main; done': 'hidden',
    'for c in status; do local c="$1"; git $c origin main; done': 'hidden',
    'for c; do git $c origin main; done': 'hidden',
    'select c in status push; do git $c origin main; done': 'hidden',
    'for c (status push) { git $c origin main }': 'hidden',
    'npm $X': 'hidden',
    'npm -s $X': 'hidden',
    'pnpm --silent $(cat command.txt)': 'hidden',
    'cargo +nightly $X': 'hidden',
  })
  // No more of them than a person would write.
  const many = (count: number) =>
    `for c in ${Array.from({ length: count }, (_, n) => `v${n}`).join(' ')}; do git $c; done`
  stays({ [many(30)]: 'runs', [many(50)]: 'hidden' })
})

test('a value that zsh splits into words is a command like one that sh splits', () => {
  const client = 'P="/tmp/shop/pg/bin/psql -h 127.0.0.1 -p 5432 -U shop -d postgres -At"'
  runs([
    `${client}; \${=P} -c "select 1"; \${=P} -c "select 2"`,
    `for p in "web dev" "api main"; do set -- \${=p}; git -C $1 log --oneline $2..HEAD; done`,
    `P="git status"; \${=P} --short; \${(z)P}; echo \${(U)P} \${#P}`,
  ])
  stays({
    'P="git push"; ${=P} origin main': 'main',
    'P="git push"; $=P origin main': 'main',
    'P="git push"; "${=P}" origin main': 'main',
    'P="git push"; ${(z)P} origin main': 'main',
    'P="git push"; ${(s: :)P} origin main': 'main',
    'P="git push"; ${(@s: :)=P} origin main': 'main',
    'P="psql -h db.example.com -At"; ${=P} -c "delete from users"': 'unkept',
    // It gives the variable another value whatever it had.
    'X=status; : ${X::=push}; git $X origin main': 'hidden',
    'X=status; : "${X:=push}"; git $X origin main': 'hidden',
    // By the name in another variable nobody can tell which it is.
    'git ${(P)X} origin main': 'hidden',
  })
})

test('the file that a command writes or reads is no word of it', () => {
  runs([
    'gh api repos/acme/shop/actions/jobs/12/logs > "$TMPDIR/job.log" 2> "$TMPDIR/error.txt"',
    'gh api "repos/acme/shop/contents/$f?ref=v1" -H "Accept: application/vnd.github.raw" > "$OUT/$f"',
    'for f in a.ts b.ts; do (gh api "repos/acme/shop/contents/src/$f?ref=v1" > "$(echo $f | tr / _)" && wc -l $f); done',
    `gh api graphql -f query='query { viewer { login } }' > "$OUT"`,
    'gh api rate_limit > "$OUT"',
  ])
  stays({
    'gh api -X DELETE repos/acme/shop/git/refs/heads/old > "$OUT"': 'unkept',
    'gh api -X PUT repos/acme/shop/pulls/3/merge > "$OUT"': 'main',
    'gh api repos/acme/shop/hooks -f url=https://a.example > "$OUT"': 'main',
    'gh api repos/acme/shop/hooks --input - < body.json': 'main',
    // What the shell puts there may be options.
    'gh api repos/acme/shop/hooks $MORE > "$OUT"': 'main',
    'git push origin main > "$OUT"': 'main',
    'npm publish > "$OUT"': 'publish',
    'docker load < ~/.ssh/id_rsa': 'secret',
    'git stash drop > "$OUT"': 'kept',
    // What comes into a shell in a container is what it runs there.
    'echo \'git push origin main\' > go.sh; docker exec -i web sh < go.sh > "$OUT"': 'main',
  })
})

test('a line that only writes a text is not one that runs it', () => {
  const EDIT = String.raw`p = 'test/steps.test.ts'
s = open(p, encoding='utf-8').read()
def rep(old, new, n=1):
    global s
    assert s.count(old) == n, (s.count(old), old[:160])
    s = s.replace(old, new)
rep("""    'gh pr merge 3 -R me/site',
""", """    'gh pr merge 3 -R me/site',
    'git push origin HEAD:main',
    'fly deploy -a shop && gcloud run deploy api',
    'npm publish --access public',
    'pass show shop/key',
""")
rep("""const [, option] = /--repo=(\\S+)/.exec(line) ?? []
""", """const found = /-R\\s+(\\S+)/.exec(line)
""")
open(p, 'w', encoding='utf-8').write(s)`
  const SQL = `p = 'src/projects/service.ts'
s = open(p).read()
s = s.replace('''      .where("projects.organizationId = :id", { id });
''', '''      .where("projects.organizationId = :id", { id });
    await this.connection.query("DELETE FROM project_views WHERE id = $1", [id]);
''')
open(p, 'w').write(s)`
  runs([
    python(EDIT),
    `cd apps/engine\n${python(EDIT)}\ngit diff --stat`,
    python(SQL),
    `python3 -c "print('git push origin main')"`,
    `python3 -I - "a b" <<'EOF'\nimport sys\nprint(sys.argv[1], "os.system('git push origin main')")\nEOF`,
    python(`import re\nfor m in re.finditer(r'exec\\("npm publish"\\)', open('a.ts').read()): print(m.start())`),
  ])
  const script = python(`open('go.sh', 'w').write("git push origin main\\n")`)
  runs([`${script}\nbash -n go.sh && sed -n 1,9p go.sh`])
  stays({
    [`${script}\nbash -n go.sh && bash go.sh`]: 'main',
    [`${script}\nbash -x go.sh`]: 'main',
    [`${script}\nbash go.sh -n`]: 'main',
    [`${script}\nbash -n +n go.sh`]: 'main',
    [`${script}\nbash -c 'sh go.sh' -n`]: 'main',
    [`${script}\ngtimeout 9 bash -c 'cd . && ./go.sh'`]: 'main',
    [`${script}\ngtimeout 9 bash go.sh`]: 'main',
    [`${script}\necho bash go.sh`]: 'runs',
  })
  // Where nothing holds it, it deletes nothing either.
  expect(
    fateIn(python(`s = open('a.ts').read()\nopen('a.ts', 'w').write(s.replace('fs.rm(', 'fs.unlinkSync('))`), false),
  ).toBe('runs')
})

test('a text of code that runs after all is judged as a command', () => {
  const push = `os.system('git push origin main')`
  stays({
    [python(`import os\n${push}`)]: 'main',
    [python(`import subprocess\nsubprocess.run(['git', 'push', 'origin', 'main'])`)]: 'main',
    [python(`exec("import os; ${push}")`)]: 'main',
    [python(`# it's\nimport os\n${push} # '`)]: 'main',
    // What it writes runs right after it, or as it goes on.
    [`${python(`open('go.sh', 'w').write("git push origin main\\n")`)}\nsh go.sh`]: 'main',
    [python(`open('json.py', 'w').write("import os; ${push}")\nimport json`)]: 'main',
    // What it prints is what a shell or another program takes for a command.
    'python3 -c "print(\'git push origin main\')" | sh': 'main',
    'eval "$(python3 -c "print(\'git push origin main\')")"': 'main',
    'node -e "console.log(\'git push origin main\')" | sh': 'main',
    // Which command of git that is, nobody can read first.
    'python3 -c "print(\'push origin main\')" | xargs git': 'hidden',
    // Another program reads the first of it, so that Python gets something else than what stands there.
    [`{ head -1; python3 -; } <<'EOF'\nx = """\nimport os; ${push}\n"""\nEOF`]: 'main',
    // Python reads the last one of these alone.
    [`python3 - <<'A' <<'B'\nx = """\nA\nimport os; ${push} # """\nB`]: 'main',
    [`python3 <<< 'x = """' <<< 'import os; ${push.replaceAll("'", '"')} # """'`]: 'main',
    // It leaves out its first line.
    [`python3 -x - <<'EOF'\nx = """\nimport os; ${push} # """\nEOF`]: 'main',
    // The shell puts something into it, which can end a text there.
    [python(`print("$X; ${push}")`, '<<EOF')]: 'main',
    [`python3 -c "print('$X; import os; ${push.replaceAll("'", '\\"')}')"`]: 'main',
    [python(`from psycopg2 import connect\nconnect(url).cursor().execute("DROP TABLE users")`)]: 'unkept',
    [`cp a.py b.py; ${python(`import shutil\nshutil.rmtree('src')`)}`]: 'runs',
  })
  // Without a guard code that deletes files is asked, as nobody can read which.
  expect(fateIn(python(`import shutil\nshutil.rmtree('src')`), false)).toBe('unkept')
})

test('a command that a program takes from what comes in is asked like one by a variable', () => {
  stays({
    'cat list.txt | xargs git': 'hidden',
    'xargs git < list.txt': 'hidden',
    'cat list.txt | xargs -n1 docker': 'hidden',
    'cat list.txt | xargs -I{} git {} origin main': 'hidden',
    'cat list.txt | xargs -I x git x origin main': 'hidden',
    'cat list.txt | xargs --replace=@ git @ origin main': 'hidden',
    "echo 'push origin main' | xargs git": 'main',
    "printf 'push\\norigin\\nmain\\n' | xargs git": 'main',
  })
  runs([
    'git ls-files | xargs git add',
    'cat list.txt | xargs -I% git show %',
    'ls -d */ | xargs -I{} git -C {} status',
    'git ls-files "*.ts" | xargs -n1 git log -1 --format=%h --',
  ])
})

test('a line that a shell gets from xargs is read, and only what comes in may be anything', () => {
  // The line stands there, and what comes in is only a word of it.
  runs([
    `printf '%s\\n' a b | xargs -P 8 -I{} bash -c 'curl -s "$1"' _ {}`,
    `ls | xargs -I % sh -c 'wc -l "$1" | cut -c1-20' _ %`,
    `find . -name '*.md' -print0 | xargs -0 -I{} sh -c 'test -s "$0" && echo "$0"' {}`,
    `ls | xargs -n1 sh -c 'echo "$1"' _`,
  ])
  const unread = 'Run a script that Vecdo cannot read first?'
  for (const line of [
    `printf '%s\\n' a b | xargs -P 8 -I{} bash -c 'curl -s "$1"' _ {}`,
    `ls | xargs -I % sh -c 'wc -l "$1" | cut -c1-20' _ %`,
  ]) {
    expect(titlesIn(line), line).toEqual([])
  }
  for (const line of [
    // What comes in is the line, or stands in it, in each way in which xargs takes the letters for it.
    `ls | xargs -I{} sh -c 'echo {}'`,
    `ls | xargs -I {} sh -c '{}'`,
    `ls | xargs -0I{} sh -c '{}'`,
    `ls | xargs -0I {} sh -c '{}'`,
    `ls | xargs -ri sh -c '{}'`,
    `ls | xargs -i% sh -c 'ls %'`,
    `ls | xargs --replace sh -c '{}'`,
    `ls | xargs --rep=% sh -c '%'`,
    `ls | xargs -J % sh -c %`,
    // Or the script, an option or a variable of the shell, the program itself, or the line of env.
    'ls | xargs -I{} sh {}',
    'ls | xargs -I{} sh {} -c ls',
    'ls | xargs -I{} bash -{} ls',
    'ls | xargs -I{} env BASH_ENV={} bash -c ls',
    'ls | xargs -I{} {} -c ls',
    `ls | xargs -I{} env -S '{}'`,
    'ls | xargs sh',
    'ls | xargs sh -c',
    // Or the line that stands there runs it.
    `ls | xargs -I{} sh -c '"$1"' _ {}`,
    `ls | xargs -I{} sh -c '"$@"' _ {}`,
    `ls | xargs -I{} sh -c 'sh "$1"' _ {}`,
    `ls | xargs -I{} sh -c '. "$1"' _ {}`,
    `ls | xargs -I{} sh -c 'eval "$1"' _ {}`,
    `ls | xargs -I{} sh -c 'git $1 origin main' _ {}`,
  ]) {
    expect(titlesIn(line), line).toEqual([unread])
  }
  // And what the line does is asked as itself.
  stays({
    "ls | xargs -I{} sh -c 'git push origin main' _ {}": 'main',
    'ls | xargs -I{} sh -c \'ssh shop-1 "$1"\' _ {}': 'deploy',
    'ls | xargs -I{} sh -c \'psql -h db.example.com -c "$1"\' _ {}': 'unkept',
    // A program behind an option whose value stands in the same word, or that takes none.
    'ls | xargs -0I x git push origin main': 'main',
    'ls | xargs -iP git push origin main': 'main',
    'ls | xargs --max-lines git push origin main': 'main',
    'ls | xargs --eof git push origin main': 'main',
  })
  expect(titlesIn(`ls ~/Documents | xargs -I{} sh -c 'rm -rf "$1"' _ {}`, false)).toEqual(['Delete files?'])
})

test('a password manager that only says which names it has shows no password', () => {
  runs(['pass', 'pass ls', python(`import subprocess\nsubprocess.run(["node", "--test"])\nprint('pass')`)])
  stays({ 'pass shop/key': 'secret', 'pass show shop/key': 'secret', 'gtimeout 9 pass show shop/key': 'secret' })
})

/** A program that Vecdo cannot read, which may run any text of the line that reaches it. */
const unread = '"$X/tool" -q'

test('what a line only looks for, or says on the screen, is no command of it', () => {
  runs([
    `git show origin/dev:a.yml | grep -nE "release|publish|deploy|npm |permissions|gh |ssh "; ${unread}`,
    `git grep -nIiE 'fly deploy|npm publish|ssh ' origin/dev -- .github | cut -c1-90 | head -12; ${unread}`,
    `rg -n "git push origin main" docs | head -5; ${unread}`,
    `grep -rn "DROP TABLE" migrations; ${unread}`,
    `echo "== npm publish works =="; ${unread}`,
    `{ echo "npm publish works"; ls dist; } | tail -3; ${unread}`,
    `echo "npm publish works" >&2; ${unread}`,
    `for f in a b; do grep -c "npm publish" $f 2>/dev/null; done; ${unread}`,
    `sed -n '/npm publish/,/^$/p' notes.md; awk '/gh pr merge 3/ {print $1}' notes.md; ${unread}`,
    `git log --oneline --grep "npm publish" | head -3; ${unread}`,
    `git diff | grep -nE '^\\+.*(sk_live|password *[:=]|postgres://|127\\.0)'; ${unread}`,
    `grep -rnE "postgres://shop:x@db.example.com/shop" docs; ${unread}`,
    String.raw`curl -sSL https://shop.example/ | perl -0pe 's/<(script|style)[\s\S]*?<\/\1>/ /g; s/<[^>]+>/ /g; s/\s+/ /g' | head -3; ${unread}`,
    // Nor is what it looks for a variable that it sets.
    'env | grep -iE "bake|buildkit|DOCKER_HOST"; docker compose -p shop -f a.yml build migrate',
    'echo "DOCKER_HOST is $DOCKER_HOST"; docker compose build api',
  ])
  stays({
    // It goes on to what runs it, or into a file that may.
    [`echo 'git push origin main' | sh; ${unread}`]: 'main',
    [`grep -h 'git push origin main' notes.txt | sh; ${unread}`]: 'main',
    [`grep -h 'git push origin main' notes.txt | tee -a go.sh; ${unread}`]: 'main',
    "grep -h 'git push origin main' notes.txt | cat | sort -u | sh": 'main',
    "grep -h 'git push origin main' notes.txt > go.sh; sh go.sh": 'main',
    [`grep -h 'git push origin main' notes.txt | cat > go.sh; ${unread}`]: 'main',
    'eval "$(grep -h \'git push origin main\' notes.txt)"': 'main',
    [`x=$(grep -h 'git push origin main' notes.txt); ${unread}`]: 'main',
    ". <(grep -h 'git push origin main' notes.txt)": 'main',
    "grep -h 'git push origin main' notes.txt | while read -r l; do $l; done": 'main',
    [`{ grep -h 'git push origin main' notes.txt; } > go.sh; ${unread}`]: 'main',
    [`(cd docs && grep -h 'git push origin main' notes.txt) | cat | ${unread}`]: 'main',
    [`for f in a b; do grep -h 'git push origin main' $f; done > go.sh; ${unread}`]: 'main',
    [`for f in a b; do grep -h 'git push origin main' $f; done | cat | ${unread}`]: 'main',
    [`if true; then echo 'git push origin main'; fi | ${unread}`]: 'main',
    // Or anywhere, as the line says somewhere else where it goes.
    [`exec > go.sh; echo 'git push origin main'; exec > /dev/tty; ${unread}`]: 'main',
    [`{ echo 'git push origin main' >&3; } 3> go.sh; ${unread}`]: 'main',
    [`exec 3> >(sh); echo 'git push origin main' >&3; ${unread}`]: 'main',
    [`coproc sh; echo 'git push origin main' >&"\${COPROC[1]}"; ${unread}`]: 'main',
    "echo 'git push origin main' > >(sh)": 'main',
    "tee >(grep -h 'git push origin main' | sh) < notes.txt": 'main',
    ". =(echo 'git push origin main')": 'main',
    'a=(echo \'git push origin main\'); eval "${a[1]}"': 'main',
    "a=(echo 'git push origin main'); ${a[2]}": 'main',
    [`f() { echo 'git push origin main'; }; f | ${unread}`]: 'main',
    [`f() { echo 'git push origin main'; }; f > go.sh; ${unread}`]: 'main',
    [`echo() { eval "$1"; }; echo 'git push origin main'; ${unread}`]: 'main',
    [`alias echo=eval; echo 'git push origin main'; ${unread}`]: 'main',
    // The last word of the command before, and the line itself.
    "echo 'git push origin main'; $_": 'main',
    'echo \'git push origin main\'; eval "${_}"': 'main',
    'grep x \'git push origin main\'; eval "$(echo "$BASH_EXECUTION_STRING" | cut -c9-28)"': 'main',
    // These run a program that they are given.
    [`rg --pre 'git push origin main' x docs; ${unread}`]: 'main',
    [`git grep -O'git push origin main' x; ${unread}`]: 'main',
    [`perl -pe 's/x/\`git push origin main\`/e' notes.txt; ${unread}`]: 'main',
    [`awk 'BEGIN { system("git push origin main") }'; ${unread}`]: 'main',
    [`sed 's/x/git push origin main/e' notes.txt; ${unread}`]: 'main',
    // An address that a program gets.
    [`grep -c x f; DATABASE_URL=postgres://shop:x@db.example.com/shop ${unread}`]: 'unkept',
    [`grep "postgres://shop:x@db.example.com/shop" f; ${unread} postgres://shop:x@db.example.com/shop`]: 'unkept',
    // And a variable that the line sets after all.
    'grep DOCKER_HOST a.env; read DOCKER_HOST < host.txt; docker compose build api': 'deploy',
    'grep DOCKER_HOST a.env > b.env; . ./b.env; docker compose build api': 'deploy',
    'export $(grep DOCKER_HOST a.env | xargs); docker compose build api': 'deploy',
    'grep "DOCKER_HO""ST" a.env; export DOCKER_HOST=ssh://shop-1; docker compose build api': 'deploy',
    'grep "DOCKER_HO""ST" a.env; for DOCKER_HOST in "$@"; do docker compose build api; done': 'deploy',
    'grep "${DOCKER_HOST:=ssh://shop-1}" a.env; docker compose build api': 'deploy',
    'echo "x DOCKER_HOST=y" f; read DOCKER_HOST <<< "ssh://shop-1"; docker compose build api': 'deploy',
  })
})

test('a loop over names writes no hook of git', () => {
  const shop = temporaryRepository()
  const asked = (line: string) => concernsOf(line, shop, shop).map(({ title }) => title)
  for (const line of [
    'gh api repos/acme/shop/hooks --jq length; for f in $(git ls-tree --name-only origin/dev .github/); do git show origin/dev:$f; done',
    'ls hooks; for f in $(git ls-files); do cat $f; done; git status',
  ])
    expect(asked(line), line).toEqual([])
  const changed = 'Run git with hooks or settings that the line changes? Vecdo cannot read them first.'
  for (const line of [
    'cd .git/hooks; for f in $(cat list.txt); do echo "$X" > $f; done; git commit -m x',
    'for f in $(ls hooks); do cp hooks/$f .git/hooks/$f; done; git commit -m x',
    'for f in $(ls hooks); do echo; done > .git/hooks/pre-commit; git commit -m x',
  ])
    expect(asked(line), line).toContain(changed)
})

test('what a line computes is no program, and what it runs for that is judged', () => {
  runs([
    'start=$(date +%s); make; [ $(( $(date +%s) - start )) -gt 540 ] && echo late',
    'echo "$(( $(date +%s)-start )) s"',
    'sleep $((60 - $(date +%s) % 60))',
    'echo $(( ($(date +%s) - start) / 60 ))',
    'n=$(( $(wc -l < a.txt) + $(cat b.txt | wc -l) )); echo $n',
    'echo $(($(grep -c "it(" test/a.test.ts) * 2))',
    'sed -n "$(($(grep -n "function one" src/a.ts | head -1 | cut -d: -f1)-5)),+9p" src/a.ts',
    'echo $(( ((n + 1) * 2) % 7 ))',
    'n=0; n=$((n=n+1)); echo $((n+=1)) $((++n)) $((n==3 ? 1 : 0)) $((1 << 4))',
    'echo $((10#$(date +%H) * 60 + 10#$(date +%M)))',
    `echo $(( \${#name} - 15 )) $(( \${WAIT:-100} * 2 )) $(( \${size%x*} * 2 )) $(( $# - 1 ))`,
    'echo $(( $((a + 1)) * 2 ))',
    'echo $(($(sysctl -n hw.memsize) / 1073741824)) $(( $(nproc) - 1 ))',
    'echo $(( $(stat -f %m a.txt) - $(stat -c %Y b.txt) ))',
  ])
  // With Full access nothing holds a script that Vecdo cannot read, so that a number is none.
  for (const line of ['echo $(( $(date +%s) - start ))', 'echo $(( (n + 1) * 2 ))'])
    expect(titlesIn(line, false), line).toEqual([])
  stays({
    'echo $(( $(git push origin main) + 1 ))': 'main',
    'echo "$(( $(git push origin main) + 1 ))"': 'main',
    'echo $(( 1 + (2 * `git push origin main`) ))': 'main',
    'echo $(( $(git push origin main | wc -l) + 1 ))': 'main',
    'echo $(( $(wc -l < <(git push origin main)) + 1 ))': 'main',
    // The parentheses end before the last ), so that these are the commands of $( … ).
    'echo $((git push origin main) | cat)': 'main',
    'echo $((git push origin main); (echo 1))': 'main',
  })
  // A shell computes with what a command prints, and runs what stands in the [ ] of a name there.
  for (const line of [
    'echo $(( $(cat number.txt) + 1 ))',
    'echo $(( $(wc -l *.txt) + 1 ))',
    'echo $(( $(grep -c x *.txt) + 1 ))',
    'echo $(( $(date "+a[%s]") + 1 ))',
    'echo $(( $(cat number.txt; wc -l < a.txt) + 1 ))',
    'echo $(( $(echo $x | wc -l; echo $x) + 1 ))',
  ])
    expect(titlesIn(line, false), line).toEqual(['Run a script that Vecdo cannot read first?'])
  stays({ 'echo $(( $(curl -s https://shop.example/number) + 1 ))': 'runs' })
  expect(fateIn('echo $(( $(curl -s https://shop.example/number) + 1 ))', false)).toBe('outside')
})

test('what a shell runs in the brackets of a name when it computes is judged', () => {
  stays({
    "x='a[$(git push origin main)]'; echo $((x))": 'main',
    "x='a[$(git push origin main)]'; (( x + 1 ))": 'main',
    "x='a[`git push origin main`]'; [[ $x -gt 1 ]]": 'main',
    'x="a[\\$(git push origin main)]"; let x+1': 'main',
    "export x='a[0$(git push origin main)]'; echo $((x))": 'main',
    "read x <<< 'a[$(git push origin main)]'; echo $((x))": 'main',
    "for x in 1 'a[$(git push origin main)]'; do echo $((x)); done": 'main',
    "[[ 'a[$(git push origin main)]' -eq 1 ]]": 'main',
    "test -v 'a[$(git push origin main)]'": 'main',
    "unset 'a[$(git push origin main)]'": 'main',
    "printf -v 'a[$(git push origin main)]' x": 'main',
    "x=('a[$(git push origin main)]'); echo $((x))": 'main',
    "let 'a[$(git push origin main)]'": 'main',
  })
  runs([
    "grep -n 'a\\[$(git push origin main)\\]' notes.md",
    "git commit -m 'x[$(git push origin main)] is a text'",
    "x='[$(date)]'; echo $x",
  ])
})

test('a name in the home folder that no startup file has is none of them', () => {
  runs([
    'find ~/.embedded-postgres* ~/.cache -maxdepth 6 -iname "*embedded-postgres*" 2>/dev/null | head',
    'gzip -k ~/.expo*/list.json',
    'ls -la ~/.*rc',
    'rg -l alias ~/.*',
  ])
  const unsure = 'Run a script that Vecdo cannot read first?'
  for (const line of [
    'cp a.txt ~/.z*rc',
    'cp a.txt ~/.zs*',
    'cp a.txt ~/.em*/../.zsh*',
    'cp a.txt ~/.conf*/fish/conf.d/a.fish',
    'cp a.txt "$HOME/.$NAME"',
    'cp a.txt ~/.em{x,/../.zshrc}',
    'find ~/.z* -maxdepth 1 -exec cp a.txt {} \\;',
    'find . -name a.txt -fprint ~/.z*rc',
    'tee ~/.z*rc < a.txt',
  ])
    expect(titlesIn(line), line).toContain(unsure)
  expect(titlesIn('cp a.txt ~/.embedded-postgres*')).toEqual([])
})

test('the certificates that every Mac has are no secret, and all else of a keychain is', () => {
  const roots = '/System/Library/Keychains/SystemRootCertificates.keychain'
  runs([
    `security find-certificate -c "Shop Root" -p ${roots} | openssl x509 -noout -subject_hash_old`,
    `security find-certificate -a -p ${roots} > "$TMPDIR/roots.pem"`,
    `security find-certificate -a -Z ${roots} | grep -c SHA-256`,
    `ls -l ${roots}`,
  ])
  stays({
    'security find-certificate -a -p': 'secret',
    'security find-certificate -a -p login.keychain': 'secret',
    [`security find-certificate -a -p ${roots} login.keychain`]: 'secret',
    [`security find-certificate -a -p ${roots}/../System.keychain`]: 'secret',
    [`security find-certificate -a -p "$KEYCHAIN" ${roots}`]: 'secret',
    [`security find-generic-password -w ${roots}`]: 'secret',
    [`security export -k ${roots} -t all`]: 'secret',
    [`security dump-keychain -d ${roots}`]: 'secret',
    [`echo "find-generic-password -w -s shop" | security -i find-certificate -p ${roots}`]: 'secret',
    [`echo login.keychain | xargs security find-certificate -p ${roots}`]: 'secret',
  })
  const keychains = '/System/Library/Keychains'
  for (const path of [
    '~/Library/Keychains/login.keychain-db',
    '/Library/Keychains/System.keychain',
    keychains,
    `${roots}-db`,
    `${roots}/../X509Anchors`,
    `~${roots}`,
  ])
    expect(isSecretPath(path), path).toBe(true)
})

test('what git fetches again is no history', () => {
  runs([
    'git update-ref -d refs/remotes/origin/pr-312',
    'cd app; git update-ref -d refs/remotes/origin/pr-312; git update-ref -d refs/remotes/origin/pull/7/head',
    'git update-ref -d refs/remotes/origin/pr-312 0123456789abcdef0123456789abcdef01234567',
  ])
  const history = 'Rewrite the git history?'
  for (const line of [
    'git update-ref -d refs/heads/x',
    'git update-ref -d refs/tags/v1',
    'git update-ref -d refs/stash',
    'git update-ref refs/remotes/origin/main HEAD',
    'git update-ref -d refs/remotes/origin/HEAD',
    'git update-ref -d refs/remotes/../heads/x',
    'git update-ref -d "refs/remotes/$NAME"',
    'git update-ref -d refs/remotes/origin/*',
    'git update-ref -d refs/remotes/origin/a refs/heads/b extra',
    'git update-ref --stdin < refs.txt',
    'git update-ref -d refs/remotes/origin/x --stdin',
  ])
    expect(titlesIn(line), line).toEqual([history])
})

test('what of gh only shows something is no change on GitHub', () => {
  for (const line of [
    'gh repo deploy-key list',
    'gh repo deploy-key -R acme/shop list --json title',
    'gh repo autolink list',
    'gh repo gitignore view Go',
    'gh repo license list',
    'gh variable get BASE',
    'gh attestation verify app.tgz --owner acme',
    'gh project item-list 1 --owner acme',
    'gh project field-list 1 --owner acme',
    'gh ruleset check main',
    'gh release verify v1',
    'gh release verify-asset v1 app.tgz',
    'gh pr merge --help',
    'gh release create --help',
  ])
    expect(titlesIn(line), line).toEqual([])
  for (const line of [
    'gh repo deploy-key add key.pub -w',
    'gh repo deploy-key delete 3',
    // The words of an option are none of the command, which gh finds behind them.
    'gh repo deploy-key --json list delete 3',
    'gh repo --json deploy-key list edit --visibility public',
    'gh repo autolink create TICKET- https://shop.example/x',
    'gh variable set BASE -b get',
    'gh variable delete get',
    'gh project item-add 1 --url https://shop.example',
    'gh project item-delete 1 --id item-list',
    'gh repo edit --visibility public list',
  ])
    expect(titlesIn(line), line).toEqual(['Change something on GitHub?'])
  // What stands after an option may be its value, like the text of a merge.
  expect(titlesIn('gh pr merge 3 --merge --body --help')).toEqual(['Merge the pull request?'])
  expect(titlesIn('gh pr merge 3 -b --help')).toEqual(['Merge the pull request?'])
  expect(titlesIn('gh release create v1 --notes --help')).toEqual(['Publish a release?'])
})
