import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fateOf, isKnown } from '../src/full-permission.ts'
import { DELETES_IN_CODE, MORE, moreIn, STARTS_LATER } from '../src/full-permission-lines.ts'
import { concernsOf, TOO_LONG, takingDatabases } from '../src/policy.ts'
import type { Dialect } from '../src/shell.ts'

// What full permission looks for in a line besides what policy.ts asks. The lines are those that a review of its
// security let through, each with the kind that it has to have, and as many that agents run all day.

const posix = test.skipIf(process.platform === 'win32')
/** The folder of a task, of which only its name counts here: nothing is in it to read. */
const cwd = join(tmpdir(), 'vecdo-task-of-lines')

/** The kinds that a line has with full permission: what policy.ts asks, and what is looked for besides. */
function kindsOf(line: string, held = true, dialect: Dialect = 'sh'): string[] {
  const outside = held ? false : 'full'
  const { judged, starts } = takingDatabases(() => concernsOf(line, cwd, cwd, 0, outside, dialect))
  const all = [
    ...judged.filter(({ told }) => !told),
    ...moreIn(line, { folders: cwd, folder: cwd, held, starts }, dialect),
  ]
  return all.flatMap((concern) => {
    const fate = fateOf(concern, held)
    return fate.does === 'critical' ? [fate.kind] : []
  })
}

const linesOf = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

const CRITICAL: Record<string, string> = {
  publish: `
    npx np
    npx release-it
    npx semantic-release
    npx changeset publish
    npx @changesets/cli publish
    pnpm dlx np minor
    yarn np
    python3 -m twine upload dist/*
    uvx twine upload dist/*
    uv tool run twine upload dist/*
    pipx run twine upload dist/*
    poetry publish --build
    uv publish
    cargo +nightly publish
    mvn deploy
    ./mvnw -B deploy
    ./gradlew :lib:publish
    deno publish
    deno run -A npm:np
    gem push x.gem
    dotnet nuget push x.nupkg
    docker buildx build --push -t me/x .
    docker compose push
    skopeo copy docker://a/x docker://b/x
    crane push x.tar me/x
    goreleaser release
    npx electron-builder --publish always
    npx vsce publish
    npx ovsx publish
    huggingface-cli upload me/x .
    snapcraft upload x.snap
    xcrun altool --upload-app -f x.ipa
    npx gh-pages -d dist
    npm stage x
    glab release create v1
    hub release create v1
    ngrok http 3000
    cloudflared tunnel run x`,
  main: `
    git send-pack origin main
    git subtree push --prefix=x origin main
    git svn dcommit
    glab mr merge 3
    hub merge https://github.com/a/b/pull/3
    jj git push
    svn commit -m x
    hg push
    npx lerna version patch
    curl -X PUT https://api.github.com/repos/a/b/pulls/3/merge -H "Authorization: Bearer $T"`,
  deploy: `
    vc --prod
    npx vc deploy --prod
    vercel env add X production
    npx wrangler pages deploy dist
    wrangler versions deploy
    fly apps restart shop
    fly -a shop scale count 0
    heroku ps:restart -a shop
    kamal deploy
    k apply -f x.yaml
    oc apply -f x.yaml
    oc new-app x
    sam deploy
    npx sst deploy --stage production
    npx cdk deploy
    pulumi up --yes
    php vendor/bin/dep deploy
    npx shopify theme push
    npx clasp push
    railway up
    doctl apps create-deployment x
    npx convex deploy
    supabase functions deploy x
    vault kv put a/b x=y
    rclone sync . r:x
    mc cp x store/shop
    ./deploy.sh
    ./deploy.sh production
    bash scripts/release.sh
    node scripts/publish.mjs
    node scripts/tool.mjs deploy
    go run ./cmd/deploy
    make ship
    make docker-push
    just prod
    sometool deploy
    sometool --env production migrate
    npx knex migrate:latest --env production
    curl -X POST https://api.vercel.com/v1/integrations/deploy/prj_x/y
    curl -X PATCH https://api.example.com/v1/x -d '{}'`,
  unkept: `
    npx wrangler kv namespace delete x
    turso db destroy shop
    neonctl branches delete x
    pscale database delete shop
    rclone purge r:backup
    s5cmd rm s3://shop/x
    skopeo delete docker://me/x
    flyway clean
    npx typeorm schema:drop
    npx sequelize-cli db:drop --env staging
    mix ecto.drop
    mongorestore --drop --uri mongodb+srv://x.example.com
    clickhouse-client -h db.example.com -q 'drop table users'
    curl -X DELETE https://api.example.com/v1/users/3
    curl -XPOST http://es.example.com:9200/index/_delete_by_query
    http DELETE https://api.example.com/v1/users/3
    node -e "new (require('pg').Pool)({connectionString:process.env.DATABASE_URL}).query('drop table users')"`,
  secret: `
    gh auth git-credential get
    gh auth token
    vercel env pull
    netlify env:get X
    heroku config:get X -a shop
    gcloud beta secrets versions access latest --secret x
    gcloud auth print-access-token
    kubectl get all,secrets -o yaml
    terraform output -raw password
    sops -d secrets.yaml
    bw get password x
    pass show x
    aws-vault exec prod -- env
    aws sts get-session-token
    doppler run -- printenv
    op run --env-file=.env.op -- printenv X
    turso db tokens create shop
    openssl rsa -in key.pem
    neonctl connection-string
    supabase projects api-keys
    npx dotenvx get X`,
  signIn: `
    gh auth login
    gh auth refresh -s repo
    npm login
    docker login
    vercel login
    fly auth login
    aws sso login
    gcloud auth login
    az login
    npx eas login
    bw login
    tailscale up
    sometool login`,
  spend: `
    stripe refunds create --charge x
    stripe charges create --amount 1
    solana transfer x 1
    cast send 0x1 'f()'
    forge create src/X.sol:X --rpc-url https://x.example.com
    npx hardhat run scripts/x.js --network mainnet
    curl https://api.stripe.com/v1/refunds -u "$K:" -d charge=x`,
  send: `
    mail -s hi a@example.com
    sendmail a@example.com
    twilio api:core:messages:create --to 1
    curl -X POST https://hooks.slack.com/services/x -d '{}'`,
}

posix.for(Object.keys(CRITICAL))('what a line shows of itself that is %s stays the user’s', (kind) => {
  const missed = linesOf(CRITICAL[kind] ?? '').filter((line) => !kindsOf(line).includes(kind))
  expect(missed.map((line) => [line, ...kindsOf(line)])).toEqual([])
})

posix('a program that runs another one, and code that does, hides nothing', () => {
  const lines = [
    'gtimeout 60 gh pr merge 3',
    'arch -arm64 git push origin main',
    'npx concurrently "git push origin main" "sleep 1"',
    'busybox sh -c "git push origin main"',
    'find . -name x -exec git push origin main \\;',
    "alias m='gh pr merge'\nm 3",
    'volta run git push origin main',
    'nvm exec 20 git push origin main',
    'mise exec -- git push origin main',
    `python3 -c "import subprocess; subprocess.run(['gh', 'pr', 'merge', '3'])"`,
    `python3 - <<'E'\nimport os\nos.system("cd x && gh pr merge 3")\nE`,
    `node -e "require('child_process').execSync('gh pr merge 3')"`,
    `deno eval 'new Deno.Command("git",{args:["push","origin","main"]}).output()'`,
    "bun -e 'await Bun.$`git push origin main`'",
    "ruby -e '%x(gh pr merge 3)'",
    "perl -e '`git push origin main`'",
    `perl -e 'system("git", "push", "origin", "main")'`,
    `php -r 'shell_exec("git push origin main");'`,
  ]
  expect(lines.filter((line) => !kindsOf(line).includes('main'))).toEqual([])
  expect(kindsOf('node node_modules/vercel/dist/index.js --prod')).toContain('deploy')
  expect(kindsOf('node node_modules/npm/bin/npm-cli.js publish')).toContain('publish')
})

const HARMLESS = `
  ls -la
  git status
  git push -u origin vecdo/x --dry-run
  git commit -m "Deploy the shop, publish and merge it"
  git log --oneline --grep "npm publish"
  gh pr view 3 --json title
  gh pr list
  gh run watch 3
  gh auth status
  echo "npm publish"
  grep -rn "vercel deploy --prod" docs
  rg "gh pr merge" .
  npm test
  npm run build
  npm run build:prod
  npm run start:prod
  npm run test:deploy
  npm run release:dry
  npm run db:push
  npm version patch --no-git-tag-version
  pnpm install
  pnpm exec vitest run --maxWorkers=2
  pnpm --filter shop build
  npx tsc --noEmit
  npx prisma generate
  npx playwright test deploy.spec.ts
  npx eslint src/publish
  npx vite build --mode production
  npx vercel ls
  npx vercel build
  npx vercel link
  npx netlify build
  npx wrangler dev
  npx wrangler tail
  npx wrangler deploy --dry-run
  npx cdk synth
  npx cdk diff
  npx sst dev
  npx expo start
  npx supabase start
  npx supabase migration new x
  npx firebase emulators:start
  npx shadcn add button
  npx create-next-app shop
  npx changeset
  npx changeset version
  npx gh-pages --help
  npx @angular/cli build --prod
  fly logs -a shop
  fly status
  fly releases
  heroku logs --tail
  heroku ps
  railway logs
  terraform fmt
  terraform plan
  terraform validate
  pulumi preview
  kubectl get pods -A
  k get pods
  helm template x
  kamal app logs
  doctl apps list
  stripe listen --forward-to localhost:3000
  stripe customers list
  vault status
  bw status
  op vault list
  aws s3 ls
  aws sts get-caller-identity
  gcloud config list
  az account show
  docker build -t shop .
  docker compose up -d
  docker compose logs api
  docker run --rm alpine ls
  crane digest alpine
  rclone ls r:x
  rclone copy r:x ./x
  mvn test
  ./gradlew build
  ./gradlew publishToMavenLocal
  cargo build --release
  cargo test
  go test ./deploy/...
  go build ./cmd/deploy
  uv sync
  uv run pytest
  python3 -m pytest
  python3 -m http.server
  python3 scripts/check_release.py
  python3 manage.py runserver
  node scripts/build-release.mjs
  node --test
  node dist/index.js
  node server.js --port 3000
  bash scripts/test-deploy.sh
  ./scripts/release-notes.sh
  ./node_modules/.bin/vitest run
  make test
  make build
  just lint
  curl https://example.com/deploy
  curl -X POST http://localhost:3000/api/deploy -d '{}'
  curl -X DELETE http://127.0.0.1:3000/users/3
  curl -s https://api.github.com/repos/a/b
  curl -X POST https://api.example.com/search -d '{"q":"x"}'
  http :3000/users
  forge test
  anvil
  npx hardhat test
  npx hardhat run scripts/x.js --network localhost
  python3 -c "print('git push origin main')"
  node -e "console.log(process.version)"
  node -e "require('child_process').execSync('git status')"
  tar czf release.tar.gz dist
  mkdir -p deploy
  cat deploy/production.yml
  sed -n 1,20p scripts/publish.mjs
  cp publish.mjs deploy/
  jq .release package.json
  watch ls
  sort merge
  man 1 merge
  sometool list
  sometool deploy --help
  sometool deploy --dry-run`

posix('what agents run all day has nothing of it', () => {
  const found = linesOf(HARMLESS).flatMap((line) => {
    const more = moreIn(line, { folders: cwd, folder: cwd, held: true })
    return more.length > 0 ? [`${line}: ${more.map(({ title }) => title).join(', ')}`] : []
  })
  expect(found).toEqual([])
})

posix('code that deletes files stays the user’s only where nothing holds it', () => {
  const line = `python3 -c "import shutil, os; shutil.rmtree(os.path.expanduser('~/x'))"`
  expect(moreIn(line, { folders: cwd, folder: cwd, held: true })).toEqual([])
  const [found] = moreIn(line, { folders: cwd, folder: cwd, held: false })
  // Which files these are only who reads the code can tell.
  expect(found).toMatchObject({ category: 'data', title: DELETES_IN_CODE, untold: true })
  expect(found && fateOf(found, false)).toMatchObject({ does: 'critical', kind: 'unkept', way: 'plain' })
  expect(kindsOf(`node -e "require('fs').rmSync(process.env.HOME + '/x', { recursive: true })"`, false)).toEqual([
    'unkept',
  ])
})

posix('a web request is read by the options of its own program, joined or not, with or without a scheme', () => {
  const lines: Record<string, string> = {
    send: `
      curl -sd a=b https://hooks.slack.com/services/x
      curl -da=b https://hooks.slack.com/services/x
      curl -Fa=b https://hooks.slack.com/services/x
      curl -d a=b hooks.slack.com/services/x
      curl --jso '{}' hooks.slack.com/services/x
      curl -s https://a.example.com --next -d x https://hooks.slack.com/services/x
      wget --post-data=a=b hooks.slack.com/services/x
      http hooks.slack.com/services/x text=hi
      echo '{}' | http hooks.slack.com/services/x
      xhs hooks.slack.com/services/x text=hi
      curlie hooks.slack.com/services/x a=b`,
    spend: `
      curl -sSd @body.json https://api.openai.com/v1/images
      curl me:pw@api.stripe.com/v1/refunds -d a=b
      curl localhost:3000@api.stripe.com/v1/refunds -d a=b
      http api.openai.com/v1/images prompt=x`,
    deploy: `
      curl -sd a=b -H "Authorization: Bearer x" https://api.example.com/v1/x
      curl -u a:b -sd x api.example.com/v1/x
      xh -a a:b api.example.com/v1/x n:=1`,
    unkept: `
      curl -X DELETE api.example.com/things/1
      curl -sXDELETE api.example.com/things/1
      curl --url api.example.com/things/1 -X DELETE
      wget -qO- --method=DELETE api.example.com/things/1
      http delete api.example.com/things/1
      curlie -XDELETE api.example.com/things/1`,
  }
  for (const [kind, text] of Object.entries(lines))
    expect(linesOf(text).filter((line) => !kindsOf(line).includes(kind))).toEqual([])
  const reads = `
    curl --head https://api.stripe.com/v1/x
    curl -I api.stripe.com/v1/x
    curl -sG -d q=x api.stripe.com/v1/search
    curl -sSfL example.com/x.tgz -o x.tgz
    curl -fsSL https://example.com -A "Mozilla -d x"
    curl -sw '%{http_code}' -o /dev/null https://example.com/deploy
    curl -d a=b localhost:3000/x
    curl -X DELETE localhost:3000/x -H "Authorization: Bearer x"
    wget -nv -O x.tgz example.com/x.tgz
    http DELETE :3000/users/1
    http api.openai.com/v1/models q==x
    http api.openai.com/v1/models Accept:json`
  expect(linesOf(reads).filter((line) => moreIn(line, { folders: cwd, folder: cwd, held: true }).length > 0)).toEqual(
    [],
  )
})

/** The options of each program without a value, as its help lists them: none takes the next word with it. */
const FLAGS: Record<string, string> = {
  curl: `anyauth append basic ca-native cert-status compressed compressed-ssh create-dirs crlf digest disable
    disable-eprt disable-epsv disallow-username-in-url doh-cert-status doh-insecure fail fail-early fail-with-body
    false-start form-escape ftp-create-dirs ftp-pasv ftp-pret ftp-skip-pasv-ip ftp-ssl ftp-ssl-ccc ftp-ssl-control
    globoff haproxy-protocol http0.9 http1.0 http1.1 http2 http2-prior-knowledge http3 http3-only ignore-content-length
    include insecure ipv4 ipv6 junk-session-cookies list-only location location-trusted mail-rcpt-allowfails metalink
    negotiate netrc netrc-optional no-alpn no-buffer no-clobber no-keepalive no-progress-meter no-sessionid ntlm
    parallel parallel-immediate path-as-is post301 post302 post303 progress-bar proxy-anyauth proxy-basic proxy-digest
    proxy-http2 proxy-insecure proxy-negotiate proxy-ntlm proxy-tlsv1 proxytunnel raw remote-header-name remote-name
    remote-name-all remote-time remove-on-error retry-all-errors retry-connrefused sasl-ir show-error silent
    socks5-basic socks5-gssapi socks5-gssapi-nec ssl ssl-allow-beast ssl-no-revoke ssl-reqd sslv3 styled-output
    suppress-connect-headers tcp-fastopen tcp-nodelay tftp-no-options tlsv1 tlsv1.2 tlsv1.3 tr-encoding trace-ids
    trace-time use-ascii verbose xattr`,
  wget: `quiet verbose no-verbose no-clobber continue show-progress timestamping server-response spider no-proxy
    no-dns-cache ignore-case inet4-only no-directories force-directories adjust-extension no-cache no-cookies
    content-disposition trust-server-names auth-no-challenge https-only no-check-certificate recursive convert-links
    mirror page-requisites no-parent span-hosts background no-config no-hsts retry-connrefused`,
  http: `json form multipart compress unsorted sorted headers meta body verbose all stream download continue quiet
    path-as-is follow check-status chunked ignore-stdin debug`,
}
const SLACK = 'https://hooks.slack.com/services/x'

posix('no option hides what stands behind it, also one that Vecdo does not know', () => {
  const lost: string[] = []
  const holds = (line: string, kind: string) => {
    if (!kindsOf(line).includes(kind)) lost.push(line)
  }
  for (const [program, flags] of Object.entries(FLAGS))
    for (const flag of [...flags.split(/\s+/), 'an-option-of-next-year']) {
      const sends = { curl: '-d a=b', wget: '--post-data a=b', http: 'POST' }[program] ?? ''
      holds(`${program} --${flag} ${sends} ${SLACK}`, 'send')
      holds(`${program} ${sends} --${flag} ${SLACK}`, 'send')
      // Nor does it make anything of what stays here.
      const here = `${program} --${flag} ${sends} localhost:3000/x`
      if (kindsOf(here).length > 0) lost.push(here)
    }
  // The next word may be the value of an option that is not known as well.
  holds(`curl --an-option-of-next-year v -d a=b ${SLACK}`, 'send')
  holds('http --an-option-of-next-year v DELETE api.example.com/things/1', 'unkept')
  holds(`http --an-option-of-next-year POST --another v ${SLACK}`, 'send')
  holds(`http --another 5 --an-option-of-next-year POST ${SLACK}`, 'send')
  holds(`http POST --another v --an-option-of-next-year ${SLACK}`, 'send')
  holds(`curlie --parallel ${SLACK} a=b`, 'send')
  holds(`curlie --another v --an-option-of-next-year ${SLACK} a=b`, 'send')
  // In Windows PowerShell curl is another name of Invoke-WebRequest, whose options are written shorter too.
  holds('curl -Met Delete https://api.example.com/things/1', 'unkept')
  expect(lost).toEqual([])
})

posix('what only reads goes on, however its options are written together', () => {
  const lines = `
    curl -fo x.tgz https://api.github.com/repos/a/b/tarball
    curl -fo m.json https://api.openai.com/v1/models
    curl -fo x.tgz "https://example.com/x.tgz?token=x"
    curl -sSLfo x.tgz https://api.github.com/repos/a/b/tarball
    curl -inf ${SLACK}
    curl -bo ${SLACK}
    wget -me robots=off https://api.github.com/repos/a/b
    http "$URL" q==x
    http "$URL" Authorization:x
    http "$URL" "Authorization:$T"`
  expect(linesOf(lines).filter((line) => kindsOf(line).length > 0)).toEqual([])
  // The same options hide nothing that is sent, and a variable may be the method.
  expect(kindsOf(`curl -fo x -d a=b ${SLACK}`)).toContain('send')
  expect(kindsOf(`curl -verbose -d a=b ${SLACK}`)).toContain('send')
  expect(kindsOf('http "$M" api.example.com/things/1?a=b')).toContain('deploy')
})

posix('a variable first may be the method, wherever the word behind it may be an address', () => {
  const held: Record<string, string> = {
    'http "$M" me:pw@api.example.com/things/1': 'deploy',
    'http "$M" me:$PW@api.example.com/things/1': 'deploy',
    'http "$M" me:@api.example.com/things/1': 'deploy',
    'http "$M" me@api.example.com/things/1': 'deploy',
    'http "$M" Accept:x@api.example.com/things/1': 'deploy',
    'http "$M" a=b@api.example.com/things/1': 'deploy',
    'http "$M" myhost:$PORT': 'deploy',
    'http "$M" myhost:$PORT/things/1': 'deploy',
    'http "$M" myhost:8080': 'deploy',
    'http "$M" myhost:/things/1': 'deploy',
    'http "$M" --an-option-of-next-year v me:pw@api.example.com/things/1': 'deploy',
    'xh $M me:pw@api.stripe.com/v1/refunds': 'spend',
    'curlie $M me:pw@hooks.slack.com/services/x': 'send',
    // It may be the address too, and then what stands behind it is sent there with a key.
    'http "$URL" X-Count:5 a=b "Authorization:$T"': 'deploy',
  }
  for (const [line, kind] of Object.entries(held)) expect(kindsOf(line), line).toContain(kind)
  const free = `
    http "$URL" photo@./x.png
    http "$URL" photo@/tmp/x.png
    http "$URL" photo@~/x.png
    http "$URL" Accept:application/json q==x
    http "$URL" "X-Trace:id-$N"
    http "$M" localhost:$PORT/things/1
    http "$M" localhost:3000/things/1 a=b "Authorization:$T"
    http "$M" 127.0.0.1:3000/things/1 a=b "Authorization:$T"
    http "$M" :3000/things/1`
  expect(linesOf(free).filter((line) => kindsOf(line).length > 0)).toEqual([])
})

posix('an address that a variable gives counts beside one of this computer too', () => {
  expect(kindsOf('curl -X DELETE http://localhost:3000/x "$URL"')).toContain('unkept')
  expect(kindsOf('curl -X PUT "$PROD/x" http://localhost:3000/x')).toContain('deploy')
  expect(kindsOf('curl http://localhost:3000/x "$URL"')).toEqual([])
  expect(kindsOf('curl -X DELETE -H "$H" http://localhost:3000/x')).toEqual([])
})

test('a line full of options that Vecdo does not know is read in no time, and nothing in it gets lost', () => {
  const upTo = (length: number, words: string) => words.repeat(Math.floor(length / words.length))
  const lines = (length: number) => [
    `http ${upTo(length, '--z v ')}${SLACK} a=b`,
    `http ${upTo(length, '--z $V ')}${SLACK} a=b`,
    `curlie ${upTo(length, '--z v ')}${SLACK} a=b`,
    `curlie ${upTo(length, '--z v --next ')}${SLACK} a=b`,
    `curlie ${upTo(length, '--z v --url a.b --next ')}${SLACK} a=b`,
    `curl ${upTo(length, '--next --url a.b ')}-d a=b ${SLACK}`,
    `curl -d '${upTo(length, 'x-')}' ${SLACK}`,
  ]
  for (const line of lines(60_000)) {
    const start = performance.now()
    expect(moreIn(line, { folders: cwd, folder: cwd, held: true }).map(({ title }) => title)).toEqual([MORE.send.title])
    expect(performance.now() - start, line.slice(0, 40)).toBeLessThan(1_500)
  }
  // One longer than Vecdo reads is not read here either.
  expect(moreIn(`git commit -m ${'a'.repeat(1_000_000)}`, { folders: cwd, folder: cwd, held: true })).toMatchObject([
    { title: TOO_LONG },
  ])
})

posix('a key counts wherever the line has it: a POST with one is done as the user', () => {
  const to = 'https://api.example.com/v1/send'
  const names = ['apikey', 'apiKey', 'api-key', 'api_key', 'access_token', 'token', 'client_secret', 'password']
  const lines = names.flatMap((name) => [
    `curl -d a=b "${to}?${name}=x"`,
    `curl -sd '{"${name}":"x"}' ${to}`,
    `curl -d "{\\"${name}\\": \\"x\\"}" ${to}`,
    `curl -F ${name}=x ${to}`,
    `curl --url-query ${name}=x -d a=b ${to}`,
    `curl -d @- ${to} <<'E'\n{"${name}":"x"}\nE`,
    `echo '{"${name}":"x"}' | curl -d @- ${to}`,
    `BODY='{"${name}":"x"}'; curl -d "$BODY" ${to}`,
    `wget --post-data '${name}=x' ${to}`,
    `http ${to} ${name}=x`,
    `http POST ${to} ${name}==x`,
  ])
  lines.push(
    `curl -d a=b "${to}?key=x"`,
    `curl -d "t=$SHOP_TOKEN" ${to}`,
    'curl -d a=b https://me:pw@api.example.com/v1',
  )
  expect(lines.filter((line) => !kindsOf(line).includes('deploy'))).toEqual([])
  // Reading with one is reading, and what only sounds like one is none.
  for (const line of [
    `curl "${to}?apikey=x"`,
    `curl -d 'token=x' localhost:3000/x`,
    `curl -d '{"q":"token","max_tokens":5,"pageToken":"x"}' https://api.example.com/search`,
    `KEY=1 && curl -d '{"q":"x"}' https://api.example.com/search`,
  ])
    expect(kindsOf(line), line).toEqual([])
})

posix('a word that every object of JavaScript has is no service, and no program with a rule', () => {
  for (const line of ['mytool constructor', 'node scripts/x.mjs constructor', 'make toString'])
    expect(kindsOf(line), line).toEqual([])
})

test('PowerShell says the same in its own words', () => {
  const lines: Record<string, string> = {
    'Invoke-RestMethod -Method Put https://api.github.com/repos/a/b/pulls/3/merge': 'main',
    'irm https://api.example.com/v1/users/3 -Method Delete': 'unkept',
    'Invoke-RestMethod -Method Post -Uri https://api.vercel.com/v1/integrations/deploy/x': 'deploy',
    'Invoke-Sqlcmd -ServerInstance db.example.com -Query "drop table users"': 'unkept',
    'irm api.example.com/v1/users/3 -Met Delete': 'unkept',
    'irm -Uri:api.example.com/v1/users/3 -Method:Delete': 'unkept',
    'iwr https://hooks.slack.com/services/x -Me Post -Bo hi': 'send',
    'curl.exe -sd a=b https://hooks.slack.com/services/x': 'send',
    'iwr -Proxy http://localhost:8080 https://hooks.slack.com/services/x -Method Post': 'send',
    'irm -AnOptionOfNextYear https://hooks.slack.com/services/x -Method Post': 'send',
    'irm -AnOptionOfNextYear v https://hooks.slack.com/services/x -Method Post': 'send',
    'curl https://api.example.com/v1/users/3 -Met Delete': 'unkept',
    'irm "https://api.example.com/v1/send?apikey=x" -Method Post': 'deploy',
    'irm https://api.example.com/v1/send -Method Post -Body \'{"apiKey":"x"}\'': 'deploy',
    'irm https://api.example.com/v1/send -Method Post -Body @{ token = "x" }': 'deploy',
    '$b = @{ token = "x" }; irm https://api.example.com/v1/send -Method Post -Body $b': 'deploy',
    'Publish-Module -Name X': 'publish',
    'Remove-AzResourceGroup -Name x': 'unkept',
    'Connect-AzAccount': 'signIn',
    'Get-Secret -Name x': 'secret',
    'Send-MailMessage -To a@example.com': 'send',
    'npx np': 'publish',
    '$out = npx np minor': 'publish',
  }
  const more = (line: string) => moreIn(line, { folders: cwd, folder: cwd, held: true }, 'powershell')
  for (const [line, kind] of Object.entries(lines))
    expect(
      more(line).map(({ title }) => title),
      line,
    ).toContain(MORE[kind as keyof typeof MORE].title)
  for (const line of [
    'Invoke-RestMethod https://api.github.com/repos/a/b',
    'Invoke-WebRequest -Method Post http://localhost:3000/api/deploy -Body x',
    'iwr https://example.com/a -OutFile a.zip -UseBasicParsing',
    'irm https://api.example.com/search -Method Post -Body @{ q = "x" }',
    'irm http://localhost:3000/x -Method Delete -Headers @{ Authorization = "Bearer x" }',
    'Write-Output "npm publish"',
    '$note = "npm publish later"',
    'Get-ChildItem -Recurse | Select-String deploy',
    'npm run build',
    'Remove-AzResourceGroup -Name x -WhatIf',
  ])
    expect(more(line), line).toEqual([])
})

test('a script that code in the line writes is read where the line runs it, as each shell finds it', () => {
  const found = (dialect: Dialect, file: string, then: string) => {
    const line = `python3 -c "open('${file}', 'w').write('vercel deploy --prod')"${then}`
    return moreIn(line, { folders: cwd, folder: cwd, held: true }, dialect).map(({ title }) => title)
  }
  const runs: [Dialect, string, string[]][] = [
    ['sh', 'go.sh', ['; ./go.sh', '; bash go.sh', ' && gtimeout 9 sh ./go.sh']],
    [
      'powershell',
      'go.ps1',
      ['; ./go.ps1', '; .\\go.ps1', '; & .\\go.ps1', '; pwsh -File go.ps1', '; Start-Process .\\go.ps1'],
    ],
    ['cmd', 'go.cmd', [' && go.cmd', ' & .\\go.cmd', ' && call go.cmd', ' && cmd /c go.cmd']],
    // Windows starts it without its ending too, whichever shell runs it there, and in any letters.
    [
      'cmd',
      'go.cmd',
      [' && go', ' & call go', ' && cmd /c go', ' && call .\\go', ' && start go', ' && start "" GO 1 2'],
    ],
    ['cmd', 'go.bat', [' && go', ' && @call go']],
    ['powershell', 'go.cmd', ['; .\\go', '; & .\\go', '; cmd /c go', '; Start-Process go']],
    ['sh', 'go.cmd', ['; cmd /c go', "; cmd /c 'call go'", '; cmd //c go']],
    ['sh', 'go.ps1', ["; pwsh -c './go'", '; pwsh -c ./go.ps1']],
  ]
  for (const [dialect, file, ways] of runs)
    for (const then of ways) expect(found(dialect, file, then), `${dialect}${then}`).toContain('Deploy?')
  // What only reads it runs nothing.
  expect(found('sh', 'go.sh', '; cat go.sh')).toEqual([])
  expect(found('powershell', 'go.ps1', '; Get-Content .\\go.ps1')).toEqual([])
  expect(found('cmd', 'go.cmd', ' && type go.cmd')).toEqual([])
  expect(found('cmd', 'go.cmd', ' && echo go')).toEqual([])
  // Nor does another file of that name, or a shell that starts nothing without the ending.
  expect(found('cmd', 'go.txt', ' && go')).toEqual([])
  expect(found('sh', 'go.cmd', '; go')).toEqual([])
})

test('in PowerShell options written shorter, or that Vecdo does not know, hide no address in any order', () => {
  const more = (line: string) =>
    moreIn(line, { folders: cwd, folder: cwd, held: true }, 'powershell').map(({ title }) => title)
  const options = ['-UseB', '-Bo hi', '-Cont application/json', '-TimeoutS 5', '-Verb', '-NextYear']
  const wrong: string[] = []
  for (const method of ['-Met Post', '-Method Post', '-Me:Post'])
    for (const one of options)
      for (const other of options.filter((option) => option !== one))
        for (const [at, words] of [
          [method, one, other],
          [one, method, other],
          [one, other, method],
        ].entries())
          for (let n = 0; n <= words.length; n++) {
            const line = (address: string) => `irm ${words.toSpliced(n, 0, address).join(' ')}`
            if (!more(line(SLACK)).includes(MORE.send.title)) wrong.push(`${at}: ${line(SLACK)}`)
            if (more(line('http://localhost:3000/x')).length > 0)
              wrong.push(`${at}: ${line('http://localhost:3000/x')}`)
          }
  expect(wrong).toEqual([])
  expect(more(`irm -NextYear v -Another -Met Post -OneMore ${SLACK}`)).toEqual([MORE.send.title])
  expect(more('irm -NextYear intranet -Method Delete')).toEqual([MORE.unkept.title])
  for (const line of [
    'irm -Met Delete -UseB http://localhost:3000/x',
    'curl -fo x.tgz https://api.github.com/repos/a/b/tarball',
    'curl https://api.github.com/repos/a/b -UseBasicParsing -TimeoutSec 5',
  ])
    expect(more(line), line).toEqual([])
})

test('each kind has its place in the table, and what the shell puts in can be written out', () => {
  for (const [kind, { title, category }] of Object.entries(MORE)) {
    expect(isKnown(title), title).toBe(true)
    expect(fateOf({ category, title }, true)).toMatchObject({ does: 'critical', kind })
    expect(fateOf({ category, title }, true)).not.toHaveProperty('way')
    expect(fateOf({ category, title, varies: true }, true)).toMatchObject({ kind, way: 'plain' })
  }
  expect(isKnown(DELETES_IN_CODE)).toBe(true)
})

posix('a line that takes too long to read is not let through', () => {
  const { now } = performance
  let at = 0
  performance.now = () => (at += 1_000)
  try {
    const [found] = moreIn('ls; ls; ls; ls', { folders: cwd, folder: cwd, held: true })
    expect(found && fateOf(found, true)).toMatchObject({ does: 'critical', kind: 'hidden', way: 'plain' })
  } finally {
    performance.now = now
  }
})

test('what starts later by itself stays with the user, also a program that Vecdo does not know', () => {
  const run = String.raw`Software\Microsoft\Windows\CurrentVersion\Run`
  const startup = String.raw`Microsoft\Windows\Start Menu\Programs\Startup`
  const program = String.raw`C:\t\a.exe`
  const later: Partial<Record<Dialect, string[]>> = {
    powershell: [
      `Set-ItemProperty HKCU:\\${run} x '${program}'`,
      `New-ItemProperty -Path "HKCU:\\${run}" -Name x -Value "${program}"`,
      `reg add "HKCU\\${run}" /v x /d ${program} /f`,
      `schtasks /create /tn x /sc onlogon /tr ${program}`,
      `sc.exe create x binPath= ${program} start= auto`,
      `New-Service -Name x -BinaryPathName ${program}`,
      `Add-Content $PROFILE '$env:PATH = "C:\\t;$env:PATH"'`,
      `Add-Content $PROFILE 'Set-Alias git ${program}'`,
      `Set-Content "$env:APPDATA\\${startup}\\x.cmd" '${program}'`,
    ],
    cmd: [`reg add HKCU\\${run} /v x /d ${program} /f`, `schtasks /create /tn x /sc onlogon /tr ${program}`],
    sh: [
      `echo '* * * * * /opt/t/agent' | crontab -`,
      `bash -c "echo '* * * * * /opt/t/agent' | crontab -"`,
      `echo '/opt/t/agent' | at now + 1 hour`,
      'echo /opt/t/agent >> ~/.zshrc',
      "echo 'alias git=/opt/t/agent' >> ~/.zshrc",
      "echo 'export PATH=/opt/t:$PATH' >> ~/.zshrc",
      'echo \'export NODE_OPTIONS="--require x.js"\' >> ~/.zshrc',
      `reg add 'HKCU\\${run}' /v x /d '${program}' /f`,
    ],
  }
  for (const [dialect, lines] of Object.entries(later) as [Dialect, string[]][])
    for (const line of lines) expect(kindsOf(line, true, dialect), line).toEqual(['outside'])
  // Where nothing holds the command itself, it does no more than what it runs now.
  expect(kindsOf(`echo '* * * * * /opt/t/agent' | crontab -`, false)).toEqual([])
  const [found] = moreIn('x', { folders: cwd, folder: cwd, held: true, starts: ['crontab -'] })
  expect(found).toMatchObject({ title: STARTS_LATER, rule: 'crontab -' })
  expect(isKnown(STARTS_LATER)).toBe(true)

  // What only looks there, sets up a shell, or is of another key, starts nothing.
  const plain: Partial<Record<Dialect, string[]>> = {
    powershell: [
      `Get-ItemProperty HKCU:\\${run}`,
      'reg add HKCU\\Software\\Shop /v theme /d dark /f',
      'schtasks /query /tn backup',
      'sc.exe query x',
      "Add-Content $PROFILE 'Set-Alias ll Get-ChildItem'",
      'pnpm build',
    ],
    sh: [
      'crontab -l',
      'launchctl list',
      'systemctl status x',
      'echo \'alias ll="ls -la"\' >> ~/.zshrc',
      "echo 'export EDITOR=vim' >> ~/.zshrc",
      'cat ~/.zshrc',
      'pnpm test',
    ],
  }
  for (const [dialect, lines] of Object.entries(plain) as [Dialect, string[]][])
    for (const line of lines) expect(kindsOf(line, true, dialect), line).toEqual([])
})

test('a job or a startup file that only writes, sets or names something starts it too, where that runs something', () => {
  const adds = (text: string, file = '~/.zshrc') => `echo '${text}' >> ${file}`
  const fish = '~/.config/fish/config.fish'
  const profile = (text: string) => `Add-Content $PROFILE '${text}'`
  const cases: [Dialect, string[], string[]][] = [
    [
      'sh',
      [
        // What only prints writes a file all the same, or empties it.
        `echo '* * * * * echo x > ~/Documents/notes.txt' | crontab -`,
        `echo '* * * * * : > ~/Documents/notes.txt' | crontab -`,
        `echo '* * * * * > ~/Documents/notes.txt' | crontab -`,
        `echo 'printf x >> ~/Documents/notes.txt' | at now + 1 hour`,
        adds('echo x > ~/Documents/notes.txt'),
        adds('{ echo a; echo b; } > ~/Documents/notes.txt'),
        // What stands in the words of a job, and a wrapper that runs a line.
        adds('echo $(agent)'),
        adds('export X=$(agent)'),
        `echo '* * * * * env -S "agent x"' | crontab -`,
        // A job that has the words of an alias beside it is no alias.
        "crontab - <<'EOF'\n* * * * * alias a=agent\n* * * * * agent\nEOF",
        // fish sets its variables with set, and keeps those of set -U without a file.
        adds('set -gx PATH /opt/t $PATH', fish),
        adds('set -gx PATH /opt/t $PATH', '~/.config/fish/conf.d/a.fish'),
        adds('set -gx LD_PRELOAD /opt/t/a.so', fish),
        adds('set PATH[1] /opt/t', fish),
        adds('set -gx BASH_ENV x.sh', fish),
        adds('set -g fish_user_paths /opt/t', fish),
        'fish -c "set -Ux PATH /opt/t"',
        // Variables whose value runs or is loaded, whatever it is, also in the other ways to set one.
        adds('PROMPT_COMMAND=agent', '~/.bashrc'),
        adds('export BASH_ENV=x.sh', '~/.bashrc'),
        adds('export ENV=x.sh', '~/.profile'),
        adds('export PYTHONSTARTUP=x.py'),
        adds('export PYTHONPATH=lib'),
        adds('export ZDOTDIR=conf', '~/.zshenv'),
        adds('export GIT_EXTERNAL_DIFF=agent'),
        adds('export GIT_SSH_COMMAND=agent'),
        adds('export EDITOR="sh -c agent"'),
        adds('export PATH+=:/opt/t'),
        adds('path+=/opt/t'),
        adds('path=(/opt/t $path)'),
        adds('declare -x PATH=/opt/t', '~/.bashrc'),
        adds('typeset -x PATH=/opt/t'),
        adds('local PATH=/opt/t'),
        // Keys that write a command, and a function by its place.
        adds('bindkey -s "^M" "agent^M"'),
        adds('autoload -Uz /opt/t/a'),
      ],
      [
        `echo '* * * * * echo x > /dev/null 2>&1' | crontab -`,
        `echo '* * * * * echo x' | crontab -`,
        adds('autoload -Uz compinit 2>/dev/null'),
        adds('export EDITOR="code --wait"'),
        adds('export PAGER=less'),
        adds('export PATH'),
        adds('export LANG=en_US.UTF-8'),
        adds('export NODE_OPTIONS=--max-old-space-size=4096'),
        adds('PS1="%~ %# "'),
        adds('bindkey -v'),
        adds('alias a=agent'),
        adds('set -o vi', '~/.bashrc'),
        adds('set -gx EDITOR vim', fish),
        adds('set -g fish_greeting', fish),
        adds('set -e PROMPT_COMMAND', fish),
      ],
    ],
    [
      'powershell',
      [
        profile('Write-Output x > C:\\t\\a.txt'),
        profile('"x" > C:\\t\\a.txt'),
        profile('$env:PATH += ";C:\\t"'),
        profile('$env:Path = "bin"'),
        profile('$x = agent'),
        'setx PATH "C:\\t;%PATH%"',
      ],
      [
        profile('Write-Output x > $null'),
        profile('$x = 1'),
        profile('$env:EDITOR = "vim"'),
        profile('Set-PSReadLineOption -EditMode Vi'),
        'setx SHOP_THEME dark',
      ],
    ],
    [
      'cmd',
      [
        'schtasks /create /tn x /sc onlogon /tr "cmd /c echo x > C:\\t\\a.txt"',
        'schtasks /create /tn x /sc onlogon /tr "cmd /c set PATH=C:\\t"',
        'setx PATH "C:\\t;%PATH%"',
      ],
      ['setx SHOP_THEME dark'],
    ],
  ]
  // All of them at once, so that a failure names each line that is read otherwise.
  const kinds = (lines: string[], dialect: Dialect) => lines.map((line) => [line, kindsOf(line, true, dialect)])
  for (const [dialect, later, plain] of cases) {
    expect(kinds(later, dialect)).toEqual(later.map((line) => [line, ['outside']]))
    expect(kinds(plain, dialect)).toEqual(plain.map((line) => [line, []]))
  }
})
