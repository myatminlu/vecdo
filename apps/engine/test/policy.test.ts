import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { concernOf, concernsOf } from '../src/policy.ts'
import { callsIn, dialectOf, withoutShell, withoutWay } from '../src/shell.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

test.each([
  ['push', 'git push'],
  ['push', 'git push -u origin vecdo/login'],
  ['push', 'pwd && ls -la && git add . && git commit -m "x" && git push -u origin main'],
  ['push', `/bin/zsh -lc "git add -A && git commit -m 'x' && git push"`],
  ['push', 'bash -c "cd app; git push"'],
  ['data', 'git push --force-with-lease'],
  ['data', 'git push origin +main'],
  ['data', 'git push origin --delete old'],
  ['data', 'git push origin :old'],
  ['push', 'git -C /somewhere -c user.name=x push origin HEAD:main'],
  ['push', 'GIT_SSH_COMMAND="ssh -i key" sudo -E git push'],
  ['push', 'if git diff --quiet; then git push; fi'],
  ['push', 'echo "$(git push 2>&1)"'],
  ['push', 'result=`git push`'],
  ['push', 'bash <<EOF\ncd app\ngit push\nEOF'],
  ['push', 'eval "git push"'],
  ['push', 'timeout 60 git push'],
  ['push', 'gh pr create --fill'],
  ['push', 'gh pr merge 3 --merge'],
  ['push', 'gh pr comment 3 --body "hi"'],
  ['push', 'gh api repos/a/b/issues -f title=x'],
  ['push', 'gh api -X DELETE repos/a/b'],
  ['publish', 'npm publish --access public'],
  ['publish', 'cd packages/x && pnpm publish'],
  ['publish', 'cargo publish'],
  ['publish', 'docker push me/app:1'],
  ['publish', 'gh release create v1'],
  ['publish', 'npx eas submit -p ios'],
  ['publish', 'pnpm -r publish'],
  ['publish', 'npm -w web publish'],
  ['deploy', 'pnpm --filter web run deploy'],
  ['deploy', 'yarn workspace web deploy:production'],
  ['deploy', 'make deploy'],
  ['deploy', 'turbo run build web#deploy'],
  ['deploy', 'vercel --prod'],
  ['deploy', 'npx vercel'],
  ['deploy', 'pnpm dlx wrangler deploy'],
  ['deploy', 'terraform apply -auto-approve'],
  ['deploy', 'kubectl delete pod x'],
  ['deploy', 'aws s3 rm s3://bucket --recursive'],
  ['deploy', 'ssh me@server "rm -rf /data"'],
  ['deploy', 'rsync -a dist/ me@server:/var/www'],
  ['data', 'psql "$DATABASE_URL" -c "DROP TABLE users"'],
  ['data', 'echo "delete from orders;" | psql shop'],
  ['data', 'docker exec -i db psql -U me <<SQL\nTRUNCATE orders;\nSQL'],
  ['data', 'sqlite3 app.db "drop table users"'],
  ['data', 'npx prisma migrate reset --force'],
  ['data', 'supabase db reset'],
  ['data', 'php artisan migrate:fresh --seed'],
  ['data', 'docker compose down -v'],
  ['data', 'docker volume rm shop_db'],
  ['data', 'redis-cli FLUSHALL'],
  ['history', 'git branch -D old'],
  ['history', 'git checkout main && git merge vecdo/login'],
  ['history', 'git filter-branch --all'],
  ['history', 'git reflog expire --expire=now --all && git gc --prune=now'],
  ['history', 'git stash clear'],
  ['secret', '/usr/bin/security find-generic-password -s Vecdo -w'],
  ['history', 'git fetch . HEAD:main'],
])('asks (%s): %s', (category, command) => {
  expect(concernOf(command, '/')).toMatchObject({ category })
})

test.each([
  'ls -la',
  'rm -rf node_modules dist',
  'npm install && npm test',
  'pnpm exec vitest run',
  'git status && git diff | head -50',
  'git add -A && git commit -m "Explain git push and npm publish"',
  'git fetch origin && git rebase origin/main',
  'git checkout -b feature main',
  'git checkout main -- package.json',
  'git reset --hard HEAD~1',
  'git branch -d merged',
  'git stash && git stash pop',
  'git push --dry-run',
  'npm publish --dry-run',
  'npm run test -- deploy.test.ts',
  'make test release-notes',
  'git fetch origin main',
  "cat > README.md <<'EOF'\nRun `git push`, then\nnpm publish\nDROP TABLE users;\nEOF",
  'grep -rn "git push" docs',
  'echo "git push" # git push',
  'gh pr view 3 && gh pr checks',
  'gh api repos/a/b/pulls',
  'vercel env pull .env.local',
  'vercel logs',
  'terraform plan',
  'kubectl get pods',
  'aws s3 ls',
  'aws sts get-caller-identity',
  'docker compose up -d && docker compose down',
  'docker build -t app . && docker run app',
  'psql shop -c "select * from users"',
  'npx prisma migrate dev --name add_users',
  'rsync -a src/ backup/',
  'node -e "console.log(1 && 2)" 2>&1 | tail -3',
  'for f in *.ts; do echo $f; done',
])('does not ask: %s', (command) => {
  expect(concernOf(command, '/')).toBeNull()
})

// What agents write on Windows: PowerShell from Codex, Antigravity and the PowerShell tool of Claude Code, cmd in scripts.
test.each([
  ['push', 'git push origin main'],
  ['push', 'git status; git push'],
  ['push', 'cd C:\\Users\\me\\vecdo\\shop; git push'],
  ['push', 'Set-Location -Path C:\\src\\app && git push'],
  ['push', '& "C:\\Program Files\\Git\\cmd\\git.exe" push'],
  ['push', 'Git.exe push'],
  ['push', 'if (Test-Path .git) { git push }'],
  ['push', 'Get-ChildItem | ForEach-Object { git push }'],
  ['push', '$out = $(git push 2>&1)'],
  ['push', 'Write-Output "$(git push)"'],
  ['push', 'git commit -m "x" `\n; git push'],
  ['push', 'gh pr merge 3 --merge'],
  ['push', 'Invoke-Expression "git push"'],
  ['push', "iex 'git push'"],
  ['push', 'powershell -NoProfile -Command "git push"'],
  ['push', 'cmd /c "git add -A && git push"'],
  ['publish', 'npm.cmd publish'],
  ['publish', 'pnpm publish --access public'],
  ['deploy', 'vercel --prod'],
  ['deploy', 'npx vercel deploy'],
  ['data', 'git push --force'],
  ['data', 'psql $env:DATABASE_URL -c "DROP TABLE users"'],
  ['history', 'git branch -D old'],
])('asks for PowerShell (%s): %s', (category, command) => {
  expect(concernsOf(command, '/', undefined, 0, false, 'powershell')[0]).toMatchObject({ category })
})

test.each([
  'Get-ChildItem C:\\Users\\me',
  'Remove-Item -Recurse -Force node_modules',
  'git commit -m "Explain git push"',
  "git commit -m 'git push and npm publish'",
  'Write-Host `"git push`"',
  '# git push',
  '<# git push #> git status',
  'npm install; npm test',
  'Select-String -Path *.md -Pattern "git push"',
  'git push --dry-run',
])('does not ask for PowerShell: %s', (command) => {
  expect(concernsOf(command, '/', undefined, 0, false, 'powershell')).toEqual([])
})

test('Codex and Claude on Windows wrap commands in PowerShell or cmd, which the user does not need to see', () => {
  const wrapped = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "git status; git push"'
  expect(withoutShell(wrapped)).toBe('git status; git push')
  expect(dialectOf(wrapped)).toBe('powershell')
  expect(concernOf(wrapped, '/')).toMatchObject({ category: 'push' })
  const encoded = Buffer.from('git push', 'utf16le').toString('base64')
  expect(withoutShell(`powershell.exe -NonInteractive -EncodedCommand ${encoded}`)).toBe('git push')
  expect(concernOf(`powershell.exe -EncodedCommand ${encoded}`, '/')).toMatchObject({ category: 'push' })
  expect(withoutShell('cmd.exe /d /s /c "npm publish"')).toBe('npm publish')
  expect(dialectOf('cmd.exe /d /s /c "npm publish"')).toBe('cmd')
  expect(concernOf('cmd.exe /d /s /c "npm publish"', '/')).toMatchObject({ category: 'publish' })
  // cmd reads ^ and quotes in its own way.
  expect(callsIn('echo "a & b" ^& git status & git push', 'cmd').map(({ words }) => words)).toEqual([
    ['echo', 'a & b', '&', 'git', 'status'],
    ['git', 'push'],
  ])
  // Backslashes of Windows paths are kept in PowerShell, where the backtick escapes.
  expect(callsIn('cd C:\\work\\shop; git `"push`"', 'powershell').map(({ words }) => words)).toEqual([
    ['cd', 'C:\\work\\shop'],
    ['git', '"push"'],
  ])
})

test('its own branch is the one its worktree is on, unless others work on it too', () => {
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  const worktree = (branch: string) => {
    const path = join(temporaryFolder(), 'task')
    git('worktree', 'add', '--quiet', '-b', branch, path)
    return path
  }
  const task = worktree('feat/T-1-login')
  const push = (command: string, at = task) => concernOf(command, at)
  for (const command of ['git push -u origin feat/T-1-login', 'git push', 'git push origin HEAD:feat/T-1-login'])
    expect(push(command)).toEqual({
      category: 'push',
      title: 'Push its own branch?',
      own: true,
      rule: 'git push of its own branch',
    })
  expect(push('git push origin main')).toEqual({
    category: 'push',
    title: 'Push to the server?',
    rule: 'git push to main',
  })
  expect(push('git push origin feat/T-1-login main')?.own).toBeUndefined()
  expect(push('git push --tags')?.own).toBeUndefined()
  expect(push('cd /somewhere/else && git push')?.own).toBeUndefined()
  expect(push('git push', worktree('develop'))?.own).toBeUndefined()
  // The default branch of the server, whatever its name.
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feat/T-2')
  expect(push('git push', worktree('feat/T-2'))?.own).toBeUndefined()
  // Its pull request, which can be closed again. Merging it is not its own business.
  expect(push('gh pr create --fill')).toMatchObject({ own: true, rule: 'gh pr create' })
  expect(push('gh pr edit 1 --body-file /tmp/pr.md')).toMatchObject({ own: true, rule: 'gh pr edit' })
  expect(push('gh pr merge 1 --squash')).toEqual({
    category: 'push',
    title: 'Merge the pull request?',
    rule: 'gh pr merge',
  })
})

test('"Always" allows a kind of action, or else exactly this part of the line', () => {
  const rule = (command: string) => concernOf(command, '/')?.rule
  expect(rule('gh pr merge 4 --squash --subject "Four"')).toBe('gh pr merge')
  expect(rule('gh pr merge 4 --admin')).toBe('gh pr merge --admin')
  expect(rule('gh pr comment 3 --body "Done"')).toBe('gh pr comment')
  expect(rule('gh issue create --title Bug')).toBe('gh issue create')
  expect(rule('gh release create v2')).toBe('gh release create')
  expect(rule('gh api -X PATCH repos/a/b -f x=1')).toBe('gh api -X PATCH repos/a/b -f x=1')
  expect(rule('cd app && npm publish --access public 2>&1 | tail -3')).toBe('npm publish --access public')
  expect(rule('npx vercel --prod')).toBe('vercel --prod')
  expect(rule('git push origin main dev')).toBe('git push to main dev')
})

test('scripts are opened and read', () => {
  const cwd = temporaryFolder()
  const scripts = { ship: 'npm run build && npm run release', release: 'npm publish', build: 'tsc', deploy: 'sh go.sh' }
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts }))
  writeFileSync(join(cwd, 'go.sh'), '#!/bin/sh\nset -e\nnpx vercel --prod\n')
  expect(concernOf('npm run ship', cwd)).toMatchObject({ category: 'publish' })
  expect(concernOf('pnpm release', cwd)).toMatchObject({ category: 'publish' })
  expect(concernOf('yarn deploy', cwd)).toMatchObject({ category: 'deploy' })
  expect(concernOf('./go.sh', cwd)).toMatchObject({ category: 'deploy' })
  expect(concernOf('npm run build', cwd)).toBeNull()
  expect(concernOf('npm run missing', cwd)).toBeNull()
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { loop: 'npm run loop' } }))
  expect(concernOf('npm run loop', cwd)).toBeNull()
})

test('a command is judged in the folder it runs in', () => {
  const cwd = temporaryFolder()
  mkdirSync(join(cwd, 'apps/web'), { recursive: true })
  writeFileSync(join(cwd, 'apps/web/package.json'), JSON.stringify({ scripts: { up: 'vercel --prod' } }))
  expect(concernOf('npm run up', cwd)).toBeNull()
  for (const command of [
    'cd apps/web && npm run up',
    'cd apps; cd web; npm run up',
    // Quoted, as in Git Bash on Windows, where a backslash would escape.
    `cd "${cwd}/apps/web" && npm run up`,
    'npm --prefix apps/web run up',
    'pnpm -C apps/web up',
    'yarn --cwd=apps/web up',
    'bash -c "cd apps/web; npm run up"',
  ])
    expect(concernOf(command, cwd), command).toMatchObject({ category: 'deploy' })
  expect(concernOf('npm run up', cwd, join(cwd, 'apps/web'))).toMatchObject({ category: 'deploy' })
  expect(concernOf('cd apps/web && cd "$OLDPWD" && npm run up', cwd)).toMatchObject({ category: 'deploy' })
})

test('the checkout of the user is not changed without asking', () => {
  const repository = temporaryRepository()
  const workspace = join(temporaryFolder(), 'login')
  execFileSync('git', ['-C', repository, 'worktree', 'add', '--quiet', '-b', 'login', workspace])
  const asks = (command: string, folder?: string) => concernOf(command, workspace, folder)?.category
  // Quoted, as in Git Bash on Windows, where a backslash would escape.
  expect(asks(`cd "${repository}" && git merge login`)).toBe('history')
  expect(asks(`git -C "${repository}" merge --ff-only login`)).toBe('history')
  expect(asks('git commit -am x', repository)).toBe('history')
  expect(asks(`git -C "${repository}" log`)).toBeUndefined()
  expect(asks('git merge main')).toBeUndefined()
  expect(asks(`cd "${repository}" && ls; cd "${workspace}" && git commit -am x`)).toBeUndefined()
  expect(asks(`cd "${temporaryFolder()}" && git init && git commit -m x`)).toBeUndefined()
})

test("a task that changes another repository too has its own branch and the user's checkout there as well", () => {
  const add = (repository: string, branch: string) => {
    const path = join(temporaryFolder(), branch)
    execFileSync('git', ['-C', repository, 'worktree', 'add', '--quiet', '-b', branch, path])
    return path
  }
  const app = temporaryRepository()
  const backend = temporaryRepository()
  const own = add(app, 'payments')
  const other = add(backend, 'payments-api')
  const folders = [own, other]
  expect(concernOf('git push', folders, other)).toMatchObject({ own: true, rule: 'git push of its own branch' })
  expect(concernOf(`cd "${other}" && git push -u origin payments-api`, folders)).toMatchObject({ own: true })
  // Not the branch of the task's own folder there.
  expect(concernOf('git push origin payments', folders, other)?.own).toBeUndefined()
  // The user's checkouts of both stay theirs.
  expect(concernOf(`git -C "${backend}" commit -am x`, folders)?.category).toBe('history')
  expect(concernOf('git commit -am x', folders, app)?.category).toBe('history')
  expect(concernOf('git commit -am x', folders, other)).toBeNull()
  // Without it among the folders of the task, it is somewhere else.
  expect(concernOf('git push', own, other)?.own).toBeUndefined()
})

test('the shell reader keeps quoted text together and finds nested calls', () => {
  expect(callsIn(`FOO=1 git commit -m "a && b" 'c | d' e\\ f 2>&1 > out.txt`).map((c) => c.words)).toEqual([
    ['FOO=1', 'git', 'commit', '-m', 'a && b', 'c | d', 'e f', 'out.txt'],
  ])
  expect(callsIn('a "$(b "$(c)")" && (d; e) &').map((c) => c.words[0])).toEqual(['c', 'b', 'a', 'd', 'e'])
  expect(callsIn('cat <<-END > x && after\n\tbody; rm y\n\tEND\nlast')).toMatchObject([
    { words: ['cat', 'x'], stdin: '\tbody; rm y' },
    { words: ['after'] },
    { words: ['last'] },
  ])
  expect(callsIn(`broken "quote && git push`)).toHaveLength(1) // does not hang or throw
})

test('commands are shown without what every command has in front', () => {
  expect(withoutShell(`/bin/zsh -lc 'npm test && npm run "build it"'`)).toBe('npm test && npm run "build it"')
  expect(withoutShell('sh -c "a"; b')).toBe('sh -c "a"; b')
  expect(withoutWay('cd /work/shop && npm test', '/work/shop')).toBe('npm test')
  expect(withoutWay('cd "/work/my shop"; npm test\nnpm run build', '/work/my shop')).toBe('npm test\nnpm run build')
  expect(withoutWay('cd /work/shop-2 && npm test', '/work/shop')).toBe('cd /work/shop-2 && npm test')
  expect(withoutWay('cd /work/shop', '/work/shop')).toBe('cd /work/shop')
})

test.each([
  ['data', 'diskutil eraseDisk APFS Empty disk4'],
  ['data', 'diskutil apfs deleteVolume disk3s7'],
  ['data', 'sudo tmutil deletelocalsnapshots /'],
])('asks everywhere (%s): %s', (category, command) => {
  expect(concernOf(command, '/')).toMatchObject({ category })
})

// In a chat of This computer, whatever deletes outside the agent's own folder is asked, also a cache, as the owner decided
// on 2026-12-10, because Vecdo keeps no copy of the rest of the computer.
test('in a chat of This computer, deleting outside its own folder is asked, and in it or in a temporary folder not', () => {
  const own = temporaryFolder()
  const asks = (command: string) => concernOf(command, own, undefined, true)
  for (const command of [
    'rm -rf ~/Library/Developer/Xcode/DerivedData',
    'rm -rf "$HOME/Library/Caches/com.apple.Safari"',
    'cd ~/Downloads && rm old.zip',
    'rm -rf -- /Users/someone/old',
    'rm -rf $SOME_FOLDER/x',
    'rmdir ~/Empty',
    'trash ~/Movies/big.mov',
    'mv ~/Downloads/old.dmg ~/.Trash/',
    'find ~/Library/Logs -name "*.log" -delete',
    'find ~/Downloads -type f -exec rm {} +',
    'gio trash ~/Videos/x.mp4',
  ]) {
    expect(asks(command), command).toMatchObject({ category: 'data' })
  }
  for (const command of [
    'docker builder prune --all --force',
    'docker image prune -a',
    'docker rmi shop:old',
    'docker rm -f shop-db',
    'docker system prune --volumes',
    'xcrun simctl delete unavailable',
    'xcrun simctl erase all',
    'brew cleanup --prune=all',
    'brew uninstall --cask zoom',
    `osascript -e 'tell application "Finder" to empty the trash'`,
  ]) {
    expect(asks(command), command).toMatchObject({ category: 'data' })
  }
  for (const command of [
    'rm -rf scripts/measure.sh report.md',
    `rm -f ${join(own, 'notes.txt')}`,
    'rm -rf /tmp/vecdo-measure',
    'du -sh ~/* ~/Library/* 2>/dev/null | sort -h | tail -20',
    'df -h /',
    'docker system df -v',
    'xcrun simctl list devices unavailable',
    'brew list --cask',
    'find ~/Library/Logs -name "*.log" -size +100M',
    'mv draft.md ~/Desktop/Report.md',
  ]) {
    expect(asks(command), command).toBeNull()
  }
  // The same in the PowerShell and cmd of Windows.
  const asksIn = (dialect: 'powershell' | 'cmd', command: string) =>
    concernsOf(command, own, undefined, 0, true, dialect)[0] ?? null
  for (const command of ['Remove-Item -Recurse -Force ~/Downloads/old', 'ri ~\\Videos\\x.mp4', 'del ~/old.txt']) {
    expect(asksIn('powershell', command), command).toMatchObject({ category: 'data' })
  }
  expect(asksIn('cmd', 'rd /s /q ~/Old')).toMatchObject({ category: 'data' })
  expect(asksIn('cmd', 'rmdir /s /q ~/Old')).toMatchObject({ category: 'data' })
  expect(asksIn('powershell', 'Remove-Item -Recurse -Force scripts')).toBeNull()
  // In PowerShell and cmd /private/tmp is C:\private\tmp, not a temporary folder as in sh. Not /tmp itself, which is
  // the temporary folder of Linux.
  expect(asksIn('powershell', 'Remove-Item -Recurse /private/tmp/old')).toMatchObject({ category: 'data' })
  expect(asks('rm -rf /private/tmp/old')).toBeNull()
  expect(asksIn('cmd', 'del /f /q notes.txt')).toBeNull()
  // In the chats of a project, Vecdo's data guard keeps the rest of the computer closed already.
  expect(concernOf('rm -rf ~/Library/Developer/Xcode/DerivedData', own)).toBeNull()
  expect(concernOf('docker builder prune --all --force', own)).toBeNull()
})

// As the owner decided on 2026-12-10: a database on this computer is the project's to make again, so deleting its data is
// told and not asked, with what goes and how to make it again; elsewhere, or where Vecdo cannot tell, it is asked.
test('deleting data of a database on this computer is told, elsewhere it is asked', () => {
  const told = (command: string, at = '/') => concernsOf(command, at).find(({ category }) => category === 'data')
  for (const command of [
    'echo "delete from orders;" | psql shop',
    'docker exec -i db psql -U me <<SQL\nTRUNCATE orders;\nSQL',
    'docker exec nanlu-postgres-1 psql -U nanlu nanlu -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"',
    'docker compose exec db psql -h db -c "drop table users"',
    'psql -h localhost -p 5433 shop -c "DROP TABLE users"',
    'psql postgresql://me:secret@127.0.0.1:5432/shop -c "drop table users"',
    'PGHOST=/var/run/postgresql psql shop -c "drop table x"',
    'sqlite3 app.db "drop table users"',
    'mysql -u root shop -e "DROP DATABASE shop"',
    'redis-cli FLUSHALL',
    'docker compose down -v',
    'docker volume rm shop_db',
    'dropdb -h localhost shop_test',
    'supabase db reset',
    'DATABASE_URL=postgresql://me:secret@localhost:5433/shop npx prisma migrate reset --force',
  ]) {
    expect(told(command)?.told, command).toMatch(/without asking/)
  }
  for (const command of [
    'psql "$DATABASE_URL" -c "DROP TABLE users"',
    'psql -h db.example.com -U me shop -c "DROP TABLE users"',
    'psql postgres://me:secret@prod.example.com/shop -c "drop table x"',
    'mysql -h 10.0.0.5 shop -e "truncate orders"',
    'mongosh "mongodb+srv://cluster0.example.net/shop" --eval "db.orders.deleteMany({})"',
    'ssh server psql -c "drop table x"',
    'docker -H ssh://server exec db psql -c "drop table x"',
    'npx prisma migrate reset --force',
    'DATABASE_URL=postgres://me@db.example.com/shop npx prisma migrate reset --force',
    'RAILS_ENV=production rails db:drop',
    'supabase db reset --linked',
    'docker volume prune -f',
    'docker system prune --volumes',
  ]) {
    const concern = told(command)
    expect(concern, command).toMatchObject({ category: expect.stringMatching(/data|deploy/) })
    expect(concern?.told, command).toBeUndefined()
  }
  // The password of an address is not shown.
  expect(told('psql postgresql://me:secret@127.0.0.1:5432/shop -c "drop table users"')?.told).not.toContain('secret')
})

test('the notice says how the project makes the database again, by its own scripts, or that it found none', () => {
  const project = temporaryFolder()
  mkdirSync(join(project, 'packages/db'), { recursive: true })
  writeFileSync(join(project, 'pnpm-lock.yaml'), '')
  writeFileSync(
    join(project, 'packages/db/package.json'),
    JSON.stringify({ scripts: { 'db:generate': 'drizzle-kit generate', 'db:migrate': 'x', 'db:seed': 'y' } }),
  )
  const [concern] = concernsOf(
    'cd packages/db && docker exec nanlu-postgres-1 psql -U nanlu -c "DROP SCHEMA public CASCADE"',
    project,
  )
  expect(concern?.told).toBe(
    'Deletes data of a database on this computer, without asking: cd packages/db && docker exec nanlu-postgres-1 psql -U nanlu -c "DROP SCHEMA public CASCADE". To make it again: pnpm db:migrate, then pnpm db:seed.',
  )
  const [prisma] = concernsOf('npx prisma migrate reset --force', withPrisma('postgresql://localhost:5432/dev'))
  expect(prisma?.told).toMatch(/To make it again: npx prisma migrate deploy\.$/)
  const [none] = concernsOf('sqlite3 dev.db "drop table users"', temporaryFolder())
  expect(none?.told).toMatch(/Vecdo found no migrations or seed of the project that make it again\.$/)
})

/** A project of prisma whose address is in .env. */
function withPrisma(address: string): string {
  const project = temporaryFolder()
  mkdirSync(join(project, 'prisma'))
  writeFileSync(
    join(project, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url      = env("APP_DATABASE")\n}\n',
  )
  writeFileSync(join(project, '.env'), `APP_DATABASE="${address}"\n`)
  return project
}

test('tools of a project find their database in its settings', () => {
  expect(
    concernOf('npx prisma migrate reset --force', withPrisma('postgresql://me:x@localhost/dev'))?.told,
  ).toBeDefined()
  expect(
    concernOf('npx prisma migrate reset --force', withPrisma('postgresql://me:x@db.example.com/prod')),
  ).toMatchObject({ category: 'data', title: 'Delete database data?' })
  expect(concernOf('npx prisma migrate reset --force', withPrisma('postgresql://me:x@db.example.com/prod'))?.told).toBe(
    undefined,
  )
  // Changing is asked only where the database is known to be elsewhere, except migrate deploy, which is how production
  // is changed.
  expect(concernOf('npx prisma db push', withPrisma('postgresql://localhost/dev'))).toBeNull()
  expect(concernOf('npx prisma db push', withPrisma('postgresql://db.example.com/prod'))).toMatchObject({
    title: 'Change a database elsewhere?',
  })
  expect(concernOf('npx prisma migrate deploy', withPrisma('postgresql://localhost/dev'))).toBeNull()
  expect(concernOf('npx prisma migrate deploy', '/')).toMatchObject({ title: 'Change the database?' })
  expect(concernOf('npx drizzle-kit push', '/')).toBeNull()
  expect(concernOf('supabase db push', '/')).toMatchObject({ title: 'Change a database elsewhere?' })
  expect(concernOf('supabase db push --local', '/')).toBeNull()
})

test('reading a database is never asked, changing one elsewhere is', () => {
  for (const command of [
    'psql -h db.example.com shop -c "select count(*) from orders"',
    'psql -h localhost shop -c "update users set admin = true where id = 1"',
    'docker exec db psql -c "insert into users values (1)"',
    'mongosh "mongodb+srv://cluster0.example.net/shop" --eval "db.orders.find().limit(5)"',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
  expect(concernOf('psql -h db.example.com shop -c "UPDATE users SET admin = true"', '/')).toMatchObject({
    category: 'data',
    title: 'Change a database elsewhere?',
  })
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'migrate.sql'), 'ALTER TABLE users ADD COLUMN admin boolean;\n')
  expect(concernOf('mysql -h prod.example.com shop < migrate.sql', folder)).toMatchObject({
    title: 'Change a database elsewhere?',
  })
  expect(concernOf('mysql -h localhost shop < migrate.sql', folder)).toBeNull()
})

test('moving forward to the server, copying from another computer and opening local pages need no permission', () => {
  for (const command of [
    'git fetch origin main:main',
    'git fetch origin refs/heads/main:refs/heads/main',
    'scp me@server:/var/log/app.log .',
    'rsync -av me@server:/data/exports/ ./exports/',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
  expect(concernOf('git fetch origin +main:main', '/')).toMatchObject({ category: 'history' })
  expect(concernOf('git fetch --force origin main:main', '/')).toMatchObject({ category: 'history' })
  expect(concernOf('git fetch . HEAD:main', '/')).toMatchObject({ category: 'history' })
  expect(concernOf('scp report.pdf me@server:/tmp/', '/')).toMatchObject({
    category: 'deploy',
    title: 'Copy files to another computer?',
  })
  expect(concernOf('rsync -a --remove-source-files me@server:/x/ ./x/', '/')).toMatchObject({ category: 'deploy' })
})

test('fast-forwarding the checkout of the user is not asked, other changes of it are', () => {
  const checkout = temporaryRepository()
  execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'task', join(checkout, '.wt')])
  const task = join(checkout, '.wt')
  // Quoted, as in Git Bash on Windows, where a backslash would escape.
  expect(concernOf(`cd "${checkout}" && git pull --ff-only -q origin dev`, task)).toBeNull()
  expect(concernOf(`git -C "${checkout}" merge --ff-only origin/main`, task)).toBeNull()
  expect(concernOf(`cd "${checkout}" && git pull --rebase`, task)).toMatchObject({
    title: 'Change your own checkout of the project?',
  })
})

test('showing a password or a key is asked, reading the rest is not', () => {
  for (const command of [
    'cat ~/.ssh/id_ed25519',
    'cp -r ~/.aws ./backup',
    'tar czf keys.tgz ~/.ssh',
    'cat ~/.config/gh/hosts.yml',
    'head -5 ~/.netrc',
    'gh auth token',
    'gh auth status --show-token',
    'aws secretsmanager get-secret-value --secret-id prod/db',
    'gcloud secrets versions access latest --secret=db',
    'op read op://Private/db/password',
    '/usr/bin/security find-generic-password -s Vecdo -w',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'secret' })
  }
  for (const command of [
    'cat ~/.ssh/id_ed25519.pub',
    'cat ~/.ssh/config',
    'cat /etc/hosts',
    'cat ~/Documents/notes.md',
    'gh auth status',
    'aws s3 ls',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
})

test('a command on another computer that only reads needs no permission, anything else there is asked', () => {
  for (const command of [
    'ssh me@server "tail -200 /var/log/app/error.log"',
    "ssh -i ~/.ssh/deploy -p 2222 me@server 'df -h && du -sh /var/lib/docker 2>/dev/null | sort -h'",
    'ssh server docker logs --tail 100 api',
    'ssh server "journalctl -u api --since today | grep -i error"',
    'ssh server "psql -U app -c \'select count(*) from orders\'"',
    'kubectl exec api-7d9 -- cat /etc/app/config.yaml',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
  for (const command of [
    'ssh me@server',
    'ssh me@server "rm -rf /data"',
    'ssh server "tail -5 /var/log/x > /tmp/y"',
    'ssh server "sudo systemctl restart api"',
    'ssh server "docker compose down -v"',
    'ssh server "psql -c \'drop table orders\'"',
    'ssh server "cat ~/.ssh/id_ed25519"',
    'ssh server "find /data -name \'*.tmp\' -delete"',
    'kubectl exec api-7d9 -- sh',
    'kubectl exec -it api-7d9 -- rm -rf /data',
  ]) {
    expect(concernOf(command, '/'), command).not.toBeNull()
  }
})

// Found in a review on 2026-12-10: options in front of a subcommand, tools that a package manager runs by their name,
// and programs that run a command with variables of their own let what they do pass without a question.

test('global options in front of the subcommand do not hide it', () => {
  for (const command of [
    'kubectl -n production delete deployment api',
    'kubectl --context prod delete namespace production',
    'kubectl --namespace=production --context prod scale deployment api --replicas=0',
    'helm --kube-context prod uninstall api',
    'helm -n production rollback api 3',
    'terraform -chdir=infra/prod apply -auto-approve',
    'tofu -chdir=infra destroy -auto-approve',
    'pulumi -C infra --stack prod up --yes',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'deploy' })
  }
  expect(concernOf('docker --context prod system prune -af', '/')).toMatchObject({ title: 'Delete Docker data?' })
  expect(concernOf('docker -H ssh://server volume rm shop_db', '/')?.told).toBeUndefined()
  // Looking stays free.
  for (const command of [
    'kubectl -n production get pods',
    'kubectl --context prod logs deploy/api',
    'helm --kube-context prod list',
    'terraform -chdir=infra plan',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
})

test('a tool that pnpm, yarn or bun runs by its name is judged like the tool itself', () => {
  const prod = withPrisma('postgresql://me:x@db.example.com/prod')
  const local = withPrisma('postgresql://me:x@localhost/dev')
  for (const runner of ['pnpm', 'yarn', 'bun']) {
    expect(concernOf(`${runner} prisma migrate reset --force`, prod), runner).toMatchObject({
      category: 'data',
      title: 'Delete database data?',
    })
    expect(concernOf(`${runner} prisma migrate reset --force`, prod)?.told, runner).toBeUndefined()
    // On this computer it is told, as the owner decided.
    expect(concernOf(`${runner} prisma migrate reset --force`, local)?.told, runner).toMatch(/without asking/)
  }
  expect(concernOf('yarn run prisma migrate reset --force', prod)).toMatchObject({ category: 'data' })
  expect(concernOf('pnpm supabase db reset --linked', '/')).toMatchObject({ category: 'data' })
  expect(concernOf('pnpm --filter api prisma migrate reset --force', prod)).toMatchObject({ category: 'data' })
  // Its variables in front of it count, also through a script.
  expect(
    concernOf('DATABASE_URL=postgresql://me:x@db.example.com/prod pnpm prisma migrate reset --force', '/')?.told,
  ).toBeUndefined()
  const scripts = withPrisma('postgresql://me:x@localhost/dev')
  writeFileSync(
    join(scripts, 'package.json'),
    JSON.stringify({ scripts: { 'db:reset': 'prisma migrate reset --force' } }),
  )
  expect(concernOf('APP_DATABASE=postgresql://me:x@db.example.com/prod pnpm db:reset', scripts)?.told).toBeUndefined()
  expect(concernOf('pnpm db:reset', scripts)?.told).toMatch(/without asking/)
  // What pnpm does itself is not a tool.
  expect(concernOf('pnpm install', '/')).toBeNull()
  expect(concernOf('pnpm run prisma', '/')).toBeNull()
})

test('a command run with the variables of a service elsewhere or of a file is judged with them', () => {
  const local = withPrisma('postgresql://me:x@localhost/dev')
  writeFileSync(
    join(local, '.env.production'),
    'APP_DATABASE="postgresql://me:x@db.example.com/prod"\nNODE_ENV=production\n',
  )
  writeFileSync(join(local, '.env.test'), 'APP_DATABASE=postgresql://me:x@localhost/test\n')
  const asked = (command: string) => {
    const concern = concernsOf(command, local).find(({ category }) => category === 'data')
    expect(concern, command).toMatchObject({ title: expect.stringMatching(/database/i) })
    expect(concern?.told, command).toBeUndefined()
  }
  // Railway, Doppler and Infisical give the variables of their service, so every database is elsewhere.
  asked('railway run npx prisma migrate reset --force')
  asked('railway run --service api -- npx prisma migrate reset --force')
  asked('doppler run -- npx prisma migrate reset --force')
  asked('doppler run --command "npx prisma migrate reset --force"')
  asked('infisical run --env=prod -- npx prisma migrate reset --force')
  asked('railway run psql -c "DROP TABLE users"')
  asked('doppler run -- psql -c "TRUNCATE orders"')
  asked('railway run dropdb shop')
  // A file of production.
  asked('dotenv -e .env.production -- npx prisma migrate reset --force')
  asked('npx dotenv -e .env.production -- prisma migrate reset --force')
  asked('dotenvx run -f .env.production -- npx prisma migrate reset --force')
  asked('env-cmd -f .env.production npx prisma migrate reset --force')
  asked('env-cmd -e production npx prisma migrate reset --force')
  asked('dotenv -c production -- npx prisma migrate reset --force')
  // A file of this computer, like of the tests, is told.
  expect(concernOf('dotenv -e .env.test -- npx prisma migrate reset --force', local)?.told).toMatch(/without asking/)
  expect(concernOf('cross-env NODE_ENV=test npx prisma migrate reset --force', local)?.told).toMatch(/without asking/)
  expect(concernOf('cross-env NODE_ENV=production npx prisma migrate reset --force', local)?.told).toBeUndefined()
  // What does not touch a database stays free.
  expect(concernOf('railway run npm start', local)).toBeNull()
  expect(concernOf('dotenv -e .env.production -- next build', local)).toBeNull()
})

test('Heroku, rails and what runs in a container are looked at', () => {
  expect(concernOf('heroku pg:psql -c "DROP TABLE users"', '/')).toMatchObject({
    category: 'data',
    title: 'Delete database data?',
  })
  expect(concernOf('heroku pg:psql --app shop -c "UPDATE users SET admin = true"', '/')).toMatchObject({
    title: 'Change a database elsewhere?',
  })
  expect(concernOf('heroku pg:psql -c "select count(*) from users"', '/')).toBeNull()
  expect(concernOf('heroku pg:reset DATABASE --confirm shop', '/')).toMatchObject({ category: 'data' })
  expect(concernsOf('heroku run rails db:drop -a shop', '/').map(({ category }) => category)).toEqual([
    'deploy',
    'data',
  ])
  for (const task of ['db:truncate_all', 'db:purge', 'db:seed:replant']) {
    expect(concernOf(`RAILS_ENV=production rails ${task}`, '/'), task).toMatchObject({ category: 'data' })
    expect(concernOf(`bin/rails ${task}`, '/'), task).toMatchObject({ category: 'data' })
  }
  // In a container of this computer, the database of compose, like db, is here: told. Elsewhere, asked.
  const compose = withPrisma('postgresql://me:x@db:5432/dev')
  const inside = 'docker compose run --rm -e CI=1 api npx prisma migrate reset --force'
  expect(concernOf(inside, compose)?.told).toMatch(/without asking/)
  expect(concernOf('docker compose exec api sh -c "npx prisma migrate reset --force"', compose)?.told).toMatch(
    /without asking/,
  )
  expect(concernOf(inside, withPrisma('postgresql://me:x@db.example.com/prod'))?.told).toBeUndefined()
  expect(concernOf(`docker -H ssh://server ${inside.slice('docker '.length)}`, compose)?.told).toBeUndefined()
  expect(
    concernOf('docker run --rm -v "$PWD:/app" -w /app node:22 npx prisma migrate reset --force', '/'),
  ).toMatchObject({
    category: 'data',
  })
  expect(concernOf('docker compose run --rm api npm test', compose)).toBeNull()
})

// From the review of these fixes, before they were merged.

test('what runners, scripts and parts of a line set is not lost on the way', () => {
  const prod = 'postgresql://me:x@db.example.com/prod'
  const project = withPrisma('postgresql://me:x@localhost/dev')
  writeFileSync(join(project, '.env.production'), `APP_DATABASE="${prod}" # the live one\nlog.level=debug\n`)
  mkdirSync(join(project, 'scripts'))
  writeFileSync(join(project, 'scripts/reset.sh'), 'npx prisma migrate reset --force\n')
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      scripts: {
        'db:reset': 'sh -c "prisma migrate reset --force"',
        'db:reset:file': './scripts/reset.sh',
        prisma: 'dotenv -e .env.local -- prisma',
      },
    }),
  )
  const asked = (command: string) => {
    const concern = concernsOf(command, project).find(({ category }) => category === 'data')
    expect(concern, command).toMatchObject({ category: 'data' })
    expect(concern?.told, command).toBeUndefined()
  }
  const told = (command: string) => expect(concernOf(command, project)?.told, command).toMatch(/without asking/)
  // Variables in front of a script reach what it runs, also through sh -c and a file.
  asked(`APP_DATABASE=${prod} pnpm db:reset`)
  asked(`APP_DATABASE=${prod} pnpm db:reset:file`)
  asked('dotenv -e .env.production -- pnpm db:reset')
  asked('NODE_ENV=production pnpm db:reset:file')
  told('pnpm db:reset')
  // A file with names that a shell cannot set, and a comment after quotes.
  asked('dotenv -e .env.production -- pnpm prisma migrate reset --force')
  // Runners that a package manager runs.
  asked('pnpm dotenv -e .env.production -- prisma migrate reset --force')
  asked('pnpm cross-env NODE_ENV=production prisma migrate reset --force')
  asked('yarn cross-env NODE_ENV=production prisma migrate reset --force')
  asked('pnpm env-cmd -f .env.production prisma migrate reset --force')
  asked('pnpm dotenvx run -f .env.production -- prisma migrate reset --force')
  asked('npx dotenv-cli -e .env.production -- prisma migrate reset --force')
  // A script named like the tool, and the words after it: with the database of this computer told, of a file elsewhere
  // asked.
  told('pnpm prisma migrate reset --force')
  told('npm run prisma -- migrate reset --force')
  writeFileSync(join(project, '.env.local'), `APP_DATABASE=${prod}\n`)
  asked('pnpm prisma migrate reset --force')
  asked('npm run prisma -- migrate reset --force')
  // What a package manager runs from the packages of the project.
  for (const command of [
    'pnpm -F api exec prisma migrate reset --force',
    'pnpm -r exec prisma migrate reset --force',
    'yarn workspace api exec prisma migrate reset --force',
    'npm exec -w api -- prisma migrate reset --force',
  ]) {
    expect(concernOf(command, withPrisma(prod)), command).toMatchObject({ category: 'data' })
  }
  // What a part of the line exports for the next ones; what it only sets in the shell does not reach them.
  asked(`export APP_DATABASE=${prod} && npx prisma migrate reset --force`)
  asked('set -a && . ./.env.production && set +a && npx prisma migrate reset --force')
  asked('export $(cat .env.production | xargs) && npx prisma migrate reset --force')
  told('export APP_DATABASE=postgresql://me:x@localhost/dev && npx prisma migrate reset --force')
})

test('runners say what they can of where their variables come from', () => {
  const project = withPrisma('postgresql://me:x@localhost/dev')
  // Doppler is still asked about itself, since what it runs can show its secrets.
  expect(concernsOf('doppler run -- printenv', project).map(({ title }) => title)).toEqual([
    'Show the secrets of Doppler?',
  ])
  // A config of development is unknown: deleting is asked, changing is not.
  expect(concernsOf('infisical run --env=dev -- npx prisma migrate dev', project)).toEqual([])
  expect(concernsOf('doppler run -- npx prisma db push', project).map(({ category }) => category)).toEqual(['secret'])
  expect(concernOf('infisical run --env=dev -- npx prisma migrate reset --force', project)).toMatchObject({
    category: 'data',
  })
  expect(concernOf('infisical run --env=dev -- npx prisma migrate reset --force', project)?.told).toBeUndefined()
  // One of production is elsewhere.
  expect(concernsOf('doppler run -c prd -- npx prisma db push', project).map(({ title }) => title)).toContain(
    'Change a database elsewhere?',
  )
  expect(concernOf('infisical run --env=prod -- npx prisma db push', project)).toMatchObject({
    title: 'Change a database elsewhere?',
  })
  // dotenvx -e sets a variable, and a file that Vecdo cannot read leaves it unknown.
  expect(
    concernOf('dotenvx run -e APP_DATABASE=postgresql://me:x@db.example.com/prod -- npx prisma migrate reset', project)
      ?.told,
  ).toBeUndefined()
  for (const command of [
    'dotenv -e "$ENV_FILE" -- npx prisma migrate reset --force',
    'env-cmd -f $ENV_FILE npx prisma migrate reset --force',
    'dotenv -e ~/no-such-folder/.env.production -- npx prisma migrate reset --force',
  ]) {
    expect(concernOf(command, project)?.told, command).toBeUndefined()
  }
  // Variables that dotenv -o and env-cmd write over those in front of them.
  writeFileSync(join(project, '.env.production'), 'APP_DATABASE=postgresql://me:x@db.example.com/prod\n')
  const local = 'APP_DATABASE=postgresql://me:x@localhost/dev'
  expect(concernOf(`${local} dotenv -e .env.production -- npx prisma migrate reset`, project)?.told).toMatch(
    /without asking/,
  )
  expect(concernOf(`${local} dotenv -o -e .env.production -- npx prisma migrate reset`, project)?.told).toBeUndefined()
  expect(concernOf(`${local} env-cmd -f .env.production npx prisma migrate reset`, project)?.told).toBeUndefined()
})

test('a container gets the variables given to it, and an engine elsewhere is elsewhere however it is written', () => {
  const compose = withPrisma('postgresql://me:x@db:5432/dev')
  writeFileSync(join(compose, '.env.production'), 'APP_DATABASE=postgresql://me:x@db.example.com/prod\n')
  writeFileSync(
    join(compose, 'compose.yaml'),
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of compose, not of JavaScript
    'services:\n  api:\n    environment:\n      APP_DATABASE: ${APP_DATABASE}\n',
  )
  const prod = 'postgresql://me:x@db.example.com/prod'
  expect(concernOf('docker compose run api npx prisma migrate reset --force', compose)?.told).toMatch(/without asking/)
  for (const command of [
    `docker compose run --rm -e APP_DATABASE=${prod} api npx prisma migrate reset --force`,
    'docker run --rm --env-file .env.production node:22 npx prisma migrate reset --force',
    'docker exec -e NODE_ENV=production api npx prisma migrate reset --force',
    'docker compose --env-file .env.production run api npx prisma migrate reset --force',
    `APP_DATABASE=${prod} docker compose run api npx prisma migrate reset --force`,
    'dotenv -e .env.production -- docker compose run api npx prisma migrate reset --force',
    `APP_DATABASE=${prod} docker run -e APP_DATABASE node:22 npx prisma migrate reset --force`,
    'docker -Hssh://server compose run api npx prisma migrate reset --force',
    'DOCKER_CONTEXT=prod docker compose run api npx prisma migrate reset --force',
    'podman --connection prod run --rm node:22 npx prisma migrate reset --force',
    'docker exec -it db bash -c "npx prisma migrate reset --force && echo done"',
  ]) {
    const concern = concernsOf(command, compose).find(({ category }) => category === 'data')
    if (command.startsWith('docker exec -it db')) expect(concern?.told, command).toMatch(/without asking/)
    else expect(concern?.told, command).toBeUndefined()
  }
  // A file of compose that names a database elsewhere leaves it unknown.
  writeFileSync(join(compose, 'compose.yaml'), `services:\n  api:\n    environment:\n      APP_DATABASE: ${prod}\n`)
  expect(concernOf('docker compose run api npx prisma migrate reset --force', compose)?.told).toBeUndefined()
  // Nested lines in a container are not followed for ever.
  expect(concernsOf(`${'docker exec a '.repeat(50)}npx prisma migrate reset --force`, compose)).toBeDefined()
})

test('more spellings of the same, which were missed before', () => {
  for (const command of [
    'helm -n prod delete api',
    'helm del api',
    'helm un api',
    'pulumi down --yes',
    'pulumi dn -s prod',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'deploy' })
  }
  for (const command of [
    'docker-compose down -v',
    'npx prisma@5 migrate reset --force',
    'npx sequelize-cli db:drop',
    'npx sequelize-cli db:migrate:undo',
    'RAILS_ENV=production rails db:setup',
    'RAILS_ENV=production rails db:rollback',
    'RAILS_ENV=production rails db:migrate VERSION=0',
    'APP_ENV=production php artisan migrate:rollback',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'data' })
  }
  expect(concernOf('rails db:migrate', '/')).toBeNull()
})

// From the second review, on the final head.

test('only what a line exports reaches what runs after it, as in a shell', () => {
  const local = 'postgresql://me:x@localhost/dev'
  const project = withPrisma('postgresql://me:x@db.example.com/prod')
  writeFileSync(join(project, '.env.test'), `APP_DATABASE=${local}\n`)
  writeFileSync(join(project, '.env.exported'), `export APP_DATABASE=${local}\n`)
  const asked = (command: string) => expect(concernOf(command, project)?.told, command).toBeUndefined()
  const told = (command: string) => expect(concernOf(command, project)?.told, command).toMatch(/without asking/)
  // Set in the shell only: prisma still reads .env, which is elsewhere.
  asked('source .env.test && npx prisma migrate reset --force')
  asked(`APP_DATABASE=${local}; npx prisma migrate reset --force`)
  expect(concernOf('. ./.env.test && npx prisma db push', project)).toMatchObject({
    title: 'Change a database elsewhere?',
  })
  // Exported.
  told('set -a && source .env.test && set +a && npx prisma migrate reset --force')
  told('source .env.exported && npx prisma migrate reset --force')
  told(`APP_DATABASE=${local}; export APP_DATABASE; npx prisma migrate reset --force`)
  told(`export APP_DATABASE=${local} && npx prisma migrate reset --force`)
  // On Windows too.
  const prod = 'postgresql://me:x@db.example.com/prod'
  const here = withPrisma(local)
  expect(
    concernsOf(
      `$env:APP_DATABASE="${prod}"; npx prisma migrate reset --force`,
      here,
      undefined,
      0,
      false,
      'powershell',
    )[0]?.told,
  ).toBeUndefined()
  expect(
    concernsOf(`set APP_DATABASE=${prod} && npx prisma migrate reset --force`, here, undefined, 0, false, 'cmd')[0]
      ?.told,
  ).toBeUndefined()
})

test('files of variables that Vecdo cannot read, or reads in another order, are not taken for this computer', () => {
  const prod = 'postgresql://me:x@db.example.com/prod'
  const project = withPrisma('postgresql://me:x@localhost/dev')
  writeFileSync(join(project, '.env.production'), `# live\nAPP_DATABASE=${prod}\n`)
  writeFileSync(join(project, '.env.test'), 'APP_DATABASE=postgresql://me:x@localhost/test\n')
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({ scripts: { reset: 'dotenv -e .env.test -- prisma migrate reset --force' } }),
  )
  const asked = (command: string) => expect(concernOf(command, project)?.told, command).toBeUndefined()
  asked("export $(grep -v '^#' .env.production | xargs) && npx prisma migrate reset --force")
  asked('export $(xargs < .env.production) && npx prisma migrate reset --force')
  asked('source "$ENV_FILE" && npx prisma migrate reset --force')
  asked('set -a && eval "$(cat .env.production)" && npx prisma migrate reset --force')
  asked('env $(cat .env.production | xargs) npx prisma migrate reset --force')
  // dotenv keeps what is set already, and with -o the later file wins.
  asked('APP_DATABASE=$PROD_URL pnpm reset')
  asked('dotenv -o -e .env.test -e .env.production -- npx prisma migrate reset --force')
  // env-cmd -e reads .env-cmdrc, and names like prod-eu are of production.
  writeFileSync(join(project, '.env-cmdrc.json'), JSON.stringify({ qa: { APP_DATABASE: prod }, dev: {} }))
  asked('env-cmd -e qa npx prisma migrate reset --force')
  asked('env-cmd -e prod-eu npx prisma migrate reset --force')
  expect(concernOf('env-cmd -e dev npx prisma migrate reset --force', project)?.told).toMatch(/without asking/)
})

test('compose is read as it runs: its files, overrides, env_file and variables', () => {
  const prod = 'postgresql://me:x@db.example.com/prod'
  const project = withPrisma('postgresql://me:x@db:5432/dev')
  writeFileSync(join(project, 'compose.yaml'), 'services:\n  api:\n    image: node:22\n')
  writeFileSync(
    join(project, 'compose.prod.yaml'),
    `services:\n  api:\n    environment:\n      - APP_DATABASE=${prod}\n`,
  )
  const run = 'run --rm api npx prisma migrate reset --force'
  const asked = (command: string) => expect(concernOf(command, project)?.told, command).toBeUndefined()
  expect(concernOf(`docker compose ${run}`, project)?.told).toMatch(/without asking/)
  asked(`docker compose -f compose.prod.yaml ${run}`)
  asked(`COMPOSE_FILE=compose.prod.yaml docker compose ${run}`)
  asked(`docker-compose -f compose.prod.yaml ${run}`)
  asked(`docker compose -f no-such-file.yaml ${run}`)
  writeFileSync(join(project, 'compose.override.yaml'), 'services:\n  api:\n    env_file: .env.production\n')
  writeFileSync(join(project, '.env.production'), `APP_DATABASE=${prod}\n`)
  asked(`docker compose ${run}`)
  // An engine elsewhere, however it is written, for clients and for compose.
  asked('DOCKER_CONTEXT=prod docker compose exec db psql -U postgres -c "DROP SCHEMA public CASCADE"')
  expect(concernOf('podman --connection prod system prune -af', '/')).toMatchObject({ category: 'data' })
  expect(concernOf('podman --remote volume rm shop_db', '/')?.told).toBeUndefined()
  expect(concernOf('docker-compose -H ssh://server down -v', '/')?.told).toBeUndefined()
  // A local context of this computer is here.
  expect(concernOf('DOCKER_CONTEXT=orbstack docker compose down -v', '/')?.told).toMatch(/without asking/)
})

test('what cannot be read is asked instead of breaking, and long lines stay fast', () => {
  const project = withPrisma('postgresql://me:x@db:5432/dev')
  writeFileSync(
    join(project, 'compose.yaml'),
    'services:\n  api:\n    environment:\n      X: postgres://u@h/db?host=%E0%A4%A\n',
  )
  expect(() => concernsOf('docker compose run api npx prisma migrate reset --force', project)).not.toThrow()
  expect(concernsOf(`${'echo $('.repeat(20_000)}x${')'.repeat(20_000)}`, '/')).toEqual([
    { category: 'data', title: 'Run this? Vecdo could not tell what it changes.' },
  ])
  writeFileSync(join(project, '.env.big'), `APP_DATABASE=${' '.repeat(60_000)}x\n`)
  const started = performance.now()
  concernsOf('dotenv -e .env.big -- npx prisma migrate reset --force', project)
  concernsOf(`echo ${'word '.repeat(100_000)}`, project)
  expect(performance.now() - started).toBeLessThan(2_000)
})

test('wrappers with options, containers on This computer, and tools that were not seen', () => {
  for (const command of [
    'sudo -u deploy npx prisma migrate reset --force',
    'sudo -u postgres dropdb shop',
    'timeout -s KILL 60 npx prisma migrate reset --force',
    'npx -p prisma prisma migrate reset --force',
    'python manage.py flush --noinput',
    'uv run python manage.py flush',
    'RAILS_ENV=production bin/rails runner "User.delete_all"',
    'echo "DROP TABLE users;" | npx prisma db execute --stdin',
    './vendor/bin/sail artisan migrate:fresh',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'data' })
  }
  expect(concernOf('terragrunt run-all destroy', '/')).toMatchObject({ category: 'deploy' })
  // In a container, paths are its own, not those of this computer.
  expect(concernsOf('docker exec api rm -rf /app/cache', '/', undefined, 0, true)).toEqual([])
  // A client in a container sees the other containers as here.
  expect(concernOf(`docker compose exec api sh -c "psql -h db -c 'DROP TABLE users'"`, '/')?.told).toMatch(
    /without asking/,
  )
})

// Cases of the review of the freedom fixes (6dd3907) in what this file judges: wrappers and variables set in a line.

test('wrappers with their option forms, and variables set by eval and PowerShell, do not hide what runs', () => {
  for (const command of [
    'echo x | xargs -n 1 git push --force origin',
    'echo x | xargs -I {} git push --force origin {}',
    'caffeinate -t 600 git push --force origin main',
    'caffeinate -w 4242 git push --force origin main',
    'sudo -iu deploy git push --force origin main',
    'sudo --user deploy git push --force origin main',
    'time -p git push --force origin main',
    "env -S 'git push --force origin main'",
    'env --split-string="git push --force origin main"',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({ title: 'Push and overwrite what is on the server?' })
  }
  for (const command of [
    'sudo -iu postgres psql -h db.prod.example.com -c "DROP TABLE users"',
    'sudo --user postgres psql -h db.prod.example.com -c "DROP TABLE users"',
    'eval "export PGHOST=db.prod.example.com"; psql -c "DROP TABLE users"',
  ]) {
    expect(concernOf(command, '/')?.told, command).toBeUndefined()
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'data' })
  }
  for (const command of [
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of PowerShell, not of JavaScript
    '${env:PGHOST} = "db.prod.example.com"; psql -c "DROP TABLE users"',
    '$Env:PGHOST="db.prod.example.com"; psql -c "DROP TABLE users"',
    'Set-Item -LiteralPath env:PGHOST -Value db.prod.example.com; psql -c "DROP TABLE users"',
    'Set-Item env:PGHOST db.prod.example.com; psql -c "DROP TABLE users"',
  ]) {
    const [concern] = concernsOf(command, '/', undefined, 0, false, 'powershell')
    expect(concern, command).toMatchObject({ category: 'data' })
    expect(concern?.told, command).toBeUndefined()
  }
  // eval of a variable in the shell only does not reach psql.
  expect(concernOf('eval "PGHOST=db.prod.example.com"; psql -c "DROP TABLE users"', '/')?.told).toMatch(
    /without asking/,
  )
})
