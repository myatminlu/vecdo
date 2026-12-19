import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { type Concern, concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// Found in a review on 2026-12-10 (#176) and still free on main on 2026-12-14: options in front of a subcommand, other
// spellings of the same, tasks of frameworks that delete data, Heroku, and runners that give a program the variables of
// a service or a file.

// A server of postgres listens here, as on a computer of a developer, whatever runs on the computer of the test.
const original = { ...probe }
beforeEach(() => {
  probe.listener = (target) => ('port' in target && target.port === 5432 ? ['postgres'] : [])
  probe.answers = () => false
})
afterEach(() => {
  Object.assign(probe, original)
})

/** A project of prisma whose database is on this computer, with a file of production beside it. */
function project(): string {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'prisma'))
  writeFileSync(
    join(folder, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url      = env("APP_DATABASE")\n}\n',
  )
  writeFileSync(join(folder, '.env'), 'APP_DATABASE="postgresql://me:x@localhost/dev"\n')
  writeFileSync(join(folder, '.env.production'), 'APP_DATABASE="postgresql://me:x@db.example.com/prod"\n')
  writeFileSync(
    join(folder, '.env-cmdrc.json'),
    JSON.stringify({ qa: { APP_DATABASE: 'postgresql://me:x@db.example.com/prod' }, dev: {} }),
  )
  return folder
}

const asked = (concerns: Concern[]) => concerns.filter((concern) => !concern.told)

test.each([
  ['deploy', 'helm --kube-context prod uninstall api'],
  ['deploy', 'helm -n production rollback api 3'],
  ['deploy', 'helm -n prod delete api'],
  ['deploy', 'helm del api'],
  ['deploy', 'helm un api'],
  ['deploy', 'terraform -chdir=infra/prod apply -auto-approve'],
  ['deploy', 'tofu -chdir=infra destroy -auto-approve'],
  ['deploy', 'terragrunt run-all destroy'],
  ['deploy', 'terragrunt run --all apply'],
  ['deploy', 'pulumi -C infra --stack prod up --yes'],
  ['deploy', 'pulumi down --yes'],
  ['deploy', 'pulumi dn -s prod'],
  ['data', 'RAILS_ENV=production rails db:truncate_all'],
  ['data', 'RAILS_ENV=production rails db:purge'],
  ['data', 'RAILS_ENV=production bin/rails db:seed:replant'],
  ['data', 'RAILS_ENV=production rails db:setup'],
  ['data', 'RAILS_ENV=production rails db:rollback'],
  ['data', 'RAILS_ENV=production rails db:migrate VERSION=0'],
  ['data', 'RAILS_ENV=production bin/rails runner "User.delete_all"'],
  ['data', 'npx sequelize-cli db:drop'],
  ['data', 'npx sequelize-cli db:migrate:undo'],
  ['data', 'APP_ENV=production php artisan migrate:rollback'],
  ['data', './vendor/bin/sail artisan migrate:fresh'],
  ['data', 'python manage.py flush --noinput'],
  ['data', 'uv run python manage.py flush'],
  ['data', './manage.py flush --noinput'],
  // What comes after -- counts also when an option or a word of the runner that Vecdo does not know comes before it, as
  // the review of #252 found: all of these were asked before.
  ['deploy', 'aws-vault exec -d 8h prod -- terraform destroy'],
  ['deploy', 'aws-vault exec --duration 1h prod -- terraform apply'],
  ['deploy', 'aws-vault exec --region eu-west-1 prod -- terraform apply'],
  ['deploy', 'aws-vault exec prod --region us-east-1 -- terraform apply'],
  ['deploy', 'aws-vault exec --mfa-token 123456 prod -- terraform apply'],
  ['data', 'aws-vault exec prod -d 1h -- rails db:drop'],
  ['data', 'chamber exec app shared -- rails db:drop'],
  ['data', 'chamber exec app/prod shared/prod -- npx prisma migrate reset --force'],
  ['deploy', 'doppler run --mount-format env --mount .env -- terraform apply'],
  ['deploy', 'doppler run --an-option-of-tomorrow value -- terraform apply'],
  ['deploy', 'dotenvx run --ignore MISSING_ENV_FILE -- terraform apply'],
  ['deploy', 'dotenvx run --log-level debug -- terraform apply'],
  ['deploy', 'infisical run --log-level debug -- terraform apply'],
  ['deploy', 'aws-vault exec -d 8h prod terraform destroy'],
])('asks (%s): %s', (category, command) => {
  expect(asked(concernsOf(command, project())).map((concern) => concern.category)).toContain(category)
})

test.each([
  'helm --kube-context prod list',
  'helm -n prod status api',
  'helm template api ./chart',
  'terraform -chdir=infra plan',
  'terraform -chdir=infra init',
  'terragrunt run-all plan',
  'pulumi -C infra preview',
  'pulumi -s prod stack output',
  'rails db:migrate',
  'bin/rails runner "puts User.count"',
  'npx sequelize-cli db:migrate',
  './vendor/bin/sail artisan migrate',
  'python manage.py migrate',
  'python manage.py test',
  'python -m pytest',
  'npx prisma db execute --file seed.sql',
  'echo "select 1" | npx prisma db execute --stdin',
  'heroku pg:psql -c "select count(*) from users"',
  'heroku logs --tail',
  'railway run npm start',
  'railway run -s api npm run build',
  'doppler run -- npm start',
  'infisical run --env=dev -- npx prisma migrate dev',
  'env-cmd -f .env.production node server.js',
  'cross-env NODE_ENV=test vitest run',
  'npx dotenv-cli -e .env.test -- vitest',
])('does not ask: %s', (command) => {
  expect(concernsOf(command, project())).toEqual([])
})

test('what prisma db execute gets is read: a deletion on this computer is told', () => {
  const [concern] = concernsOf('echo "DROP TABLE users;" | npx prisma db execute --stdin', project())
  expect(concern).toMatchObject({ category: 'data', told: expect.stringMatching(/without asking/) })
})

test('Heroku: its databases are elsewhere, and deleting their data is deploying and deleting both', () => {
  const folder = project()
  const titles = (command: string) =>
    asked(concernsOf(command, folder)).map(({ category, title }) => `${category}: ${title}`)
  expect(titles('heroku pg:psql -c "DROP TABLE users"')).toEqual(['data: Delete database data?'])
  expect(titles('heroku pg:psql --app shop -c "UPDATE users SET admin = true"')).toEqual([
    'data: Change a database elsewhere?',
  ])
  expect(titles('echo "DROP TABLE users" | heroku pg:psql')).toEqual(['deploy: Deploy?', 'data: Delete database data?'])
  // A standing yes to deploying never lets the data go.
  expect(titles('heroku pg:reset DATABASE --confirm shop')).toEqual(['deploy: Deploy?', 'data: Delete database data?'])
  expect(titles('heroku run rails db:drop -a shop')).toEqual(['deploy: Deploy?', 'data: Delete database data?'])
  expect(titles('heroku run -a shop -- rails db:migrate')).toEqual([
    'deploy: Deploy?',
    'data: Change a database elsewhere?',
  ])
})

test('runners give a program the variables of a service elsewhere or of a file, after their own options', () => {
  const folder = project()
  const deletes = (command: string) =>
    expect(
      asked(concernsOf(command, folder)).map(({ title }) => title),
      command,
    ).toContain('Delete database data?')
  // Railway gives the variables of its service, so its databases are elsewhere.
  deletes('railway run npx prisma migrate reset --force')
  deletes('railway run --service api -- npx prisma migrate reset --force')
  deletes('railway run psql -c "DROP TABLE users"')
  deletes('railway run dropdb shop')
  // A command given as one line, and files or environments of env-cmd, also those that Vecdo cannot read.
  deletes('doppler run --command "npx prisma migrate reset --force"')
  deletes('env-cmd -f .env.production npx prisma migrate reset --force')
  deletes('env-cmd -e production npx prisma migrate reset --force')
  deletes('env-cmd -e qa npx prisma migrate reset --force')
  deletes('env-cmd -f $ENV_FILE npx prisma migrate reset --force')
  deletes('APP_DATABASE=postgresql://me:x@localhost/dev env-cmd -f .env.production npx prisma migrate reset')
  deletes('npx dotenv-cli -e .env.production -- prisma migrate reset --force')
  // A variable in front, as without cross-env: production is asked, and a variable that names no database leaves it
  // here, so that its deletion is told (#257).
  deletes('cross-env NODE_ENV=production npx prisma migrate reset --force')
  expect(concernsOf('cross-env NODE_ENV=test npx prisma migrate reset --force', folder)).toMatchObject([
    { category: 'data', told: expect.stringMatching(/without asking/) },
  ])
  // With a shell, the rest is one line (#257).
  deletes('env-cmd --use-shell -f .env.production "npx prisma migrate reset --force && echo done"')
  deletes('cross-env-shell NODE_ENV=production "npx prisma migrate reset --force && echo done"')
  // A config of production is elsewhere: changing its database is asked too.
  for (const command of [
    'railway run npx prisma db push',
    'doppler run -c prd -- npx prisma db push',
    'infisical run --env=prod -- npx prisma db push',
  ]) {
    expect(
      asked(concernsOf(command, folder)).map(({ title }) => title),
      command,
    ).toEqual(['Change a database elsewhere?'])
  }
  // And what they run otherwise counts as it is.
  for (const command of ['doppler run --command "git push --force"', 'railway run git push --force origin main']) {
    expect(
      asked(concernsOf(command, folder)).map(({ category }) => category),
      command,
    ).toContain('data')
  }
})
