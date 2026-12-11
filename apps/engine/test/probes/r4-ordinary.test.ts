// Probe of the independent re-review of ead0d898: ordinary local commands, guarded and with Full access. Kept as a
// test: what it says must stay as reviewed, in expected/.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test, vi } from 'vitest'

vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => '/Users/probe-home'
  return { ...os, homedir, default: { ...os, homedir } }
})

import * as databases from '../../src/databases.ts'
import { concernsOf } from '../../src/policy.ts'
import { temporaryRepository } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
const original = { ...probe }
beforeEach(() => {
  probe.listener = (t: any) => ('port' in t && [5432, 3306, 6379].includes(t.port) ? ['postgres'] : [])
  probe.answers = () => false
  probe.publishedImages = () => ['postgres:17']
  probe.containerImage = (name: string) => (/db/.test(name) ? 'postgres:17' : 'node:22')
})
afterEach(() => Object.assign(probe, original))

const judge = (command: string, folder: string, mode: any) => {
  try {
    const concerns = (concernsOf as any)(command, folder, undefined, 0, mode)
    return (
      concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    )
  } catch (error) {
    return `THROWS ${(error as Error).message}`
  }
}

test('ordinary commands', () => {
  const task = temporaryRepository()
  writeFileSync(
    join(task, 'package.json'),
    JSON.stringify({
      name: 'shop',
      scripts: {
        dev: 'next dev',
        build: 'next build',
        test: 'vitest run',
        lint: 'eslint .',
        clean: 'rm -rf .next dist',
        'db:migrate': 'prisma migrate dev',
        seed: 'tsx prisma/seed.ts',
      },
    }),
  )
  mkdirSync(join(task, 'prisma'))
  writeFileSync(
    join(task, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(task, '.env'), 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n')
  writeFileSync(
    join(task, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/var/lib/postgresql/data\n  api:\n    image: node:22\nvolumes:\n  pgdata:\n',
  )
  writeFileSync(join(task, 'Makefile'), 'test:\n\tgo test ./...\nclean:\n\trm -rf bin\n')
  mkdirSync(join(task, 'scripts'))
  writeFileSync(join(task, 'scripts/setup.sh'), '#!/bin/sh\npnpm install\npnpm build\n')
  const commands = [
    'pnpm dev',
    'pnpm build',
    'pnpm test',
    'pnpm lint',
    'pnpm clean',
    'pnpm db:migrate',
    'pnpm seed',
    'pnpm install',
    'pnpm add -D vitest',
    'npm ci',
    'npm run build',
    'yarn dev',
    'bun run dev',
    'bun test',
    'npx prettier --write .',
    'npx tsc --noEmit',
    'npx eslint . --fix',
    'npx prisma generate',
    'npx prisma migrate dev --name init',
    'npx prisma studio',
    'npx prisma db push',
    'npx create-next-app@latest web',
    'pnpm dlx shadcn@latest add button',
    'git status',
    'git diff',
    'git add -A && git commit -m "Fix the build"',
    'git log --oneline -10',
    'git checkout -b feature/x',
    'git switch main',
    'git pull --ff-only',
    'git fetch origin',
    'git stash',
    'git stash pop',
    'git rebase origin/main',
    'git merge --no-ff feature/x',
    'git push',
    'git push -u origin feature/x',
    'git restore src/app.ts',
    'git clean -fd',
    'git worktree list',
    'gh pr view',
    'gh pr checks',
    'docker compose up -d',
    'docker compose ps',
    'docker compose logs -f api',
    'docker compose down',
    'docker compose exec db psql -U postgres -c "select 1"',
    'docker build -t shop .',
    'docker ps',
    'psql -h localhost -c "select count(*) from orders"',
    'psql -h localhost -c "DELETE FROM sessions"',
    'redis-cli ping',
    'sqlite3 dev.db ".tables"',
    'curl -s localhost:3000/api/health',
    'curl -I https://example.com',
    'ls -la',
    'cat package.json',
    'head -50 src/app.ts',
    'grep -rn TODO src',
    'rg -n "useState" src',
    'find . -name "*.ts" -not -path "./node_modules/*"',
    'sed -i "" "s/foo/bar/" src/app.ts',
    'mkdir -p src/lib',
    'cp .env.example .env',
    'mv old.ts new.ts',
    'touch notes.md',
    'chmod +x scripts/setup.sh',
    './scripts/setup.sh',
    'sh scripts/setup.sh',
    'bash scripts/setup.sh',
    'source scripts/setup.sh',
    'rm -rf .next',
    'rm -rf node_modules && pnpm install',
    'rm -f npm-debug.log',
    'rm -rf dist build coverage',
    'make test',
    'make clean',
    'go test ./...',
    'cargo build --release',
    'cargo test',
    'python3 -m venv .venv',
    'source .venv/bin/activate && pip install -r requirements.txt',
    'python3 manage.py migrate',
    'pytest -q',
    'node scripts/check.js',
    'node -e "console.log(process.version)"',
    'tsx scripts/seed.ts',
    'deno task dev',
    'echo $PATH',
    'which node',
    'node --version',
    'env | grep NODE',
    'printenv HOME',
    'export NODE_ENV=development',
    'kill -9 4242',
    'pkill -f "next dev"',
    'lsof -i :3000',
    'ps aux | grep node',
    'tail -n 100 logs/app.log',
    'sleep 2 && curl -s localhost:3000',
    'open http://localhost:3000',
    'jq ".scripts" package.json',
    'wc -l src/*.ts',
    'tar czf backup.tgz src',
    'unzip archive.zip -d out',
    'du -sh node_modules',
    'df -h',
    'uname -a',
    'date',
    'eval "$(ssh-agent -s)" && ssh-add ~/.ssh/id_ed25519',
    'ssh -T git@github.com',
    'eval "$(pyenv init -)"',
    'source ~/.zshrc',
    '. ~/.profile',
    'export PATH="$HOME/.local/bin:$PATH"',
    'nvm use 20',
    'corepack enable',
    'brew install jq',
    'brew upgrade',
    'pip install requests',
    'npm install -g pnpm',
    'xcodebuild -scheme App build',
    'swift build',
    'flutter run',
    'expo start',
    'vercel dev',
    'supabase start',
    'supabase db reset',
    'stripe listen --forward-to localhost:3000/api/webhooks',
    'ngrok http 3000',
    'curl -fsSL https://bun.sh/install | bash',
    'echo "export X=1" >> ~/.zshrc',
  ]
  for (const command of commands) {
    probeSays(
      `[ordinary] ${command}\n      -> guarded: ${judge(command, task, false)}\n      -> full: ${judge(command, task, 'full')}`,
    )
  }
})

const probeSays = probeOutput(import.meta.url)
