import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fateOfLine } from '../src/full-permission.ts'
import { moreIn } from '../src/full-permission-lines.ts'
import { concernsOf, takingDatabases } from '../src/policy.ts'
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
