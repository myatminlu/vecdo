import { expect, test } from 'vitest'
import { moreIn } from '../src/full-permission-lines.ts'
import { webRequests } from '../src/web-requests.ts'

// Trying the server that a task runs itself is no change of what runs elsewhere, also where a line puts some of the words
// of curl there only sometimes, or says itself that a name is this computer. Each was left out as such a change.

const kindsOf = (line: string) =>
  moreIn(line, { folders: '/work', folder: '/work', held: true }).map(({ title }) => title)
const elsewhere = 'Change what runs or is stored elsewhere?'
const key = '-H "authorization: Bearer x"'

test('words that stand there only where a variable has a value are words like others', () => {
  for (const line of [
    `curl -X PATCH ${key} \${b:+-d "$b"} http://localhost:3399/v1/x`,
    `r() { curl -s -X $2 ${key} \${3:+-d "$3"} "http://localhost:3399/v1$1"; }; r /x PATCH '{"a":1}'`,
    `curl \${T:+-H "Authorization: Bearer $T"} -X PUT -d a=1 http://localhost:3399/v1/x`,
    `curl \${T+-H "Authorization: Bearer $T"} \${b:+-d "{}" -X PUT} http://localhost:3399/v1/x`,
    `curl \${b:+-d "\${b}"} -X PUT ${key} http://127.0.0.1:3399/v1/x`,
  ])
    expect(kindsOf(line), line).toEqual([])
  // Each counts with these words and without them, and an address in them is one.
  for (const line of [
    `curl -X PATCH ${key} \${b:+-d "$b"} https://shop.example/v1/x`,
    `curl ${key} \${b:+-X PATCH} https://shop.example/v1/x`,
    `curl ${key} \${b:+-X GET} -X PATCH \${c:+-I} https://shop.example/v1/x`,
    `curl -X PATCH ${key} \${b:+https://shop.example/v1/x} http://localhost:3399/v1/x`,
    `curl -X PATCH ${key} \${b:+--url https://shop.example/v1/x} http://localhost:3399/v1/x`,
    // One that gives the address itself may be anywhere.
    `curl -X PATCH ${key} \${b:+$b} http://localhost:3399/v1/x`,
    `curl -X PATCH ${key} \${b:+-d x} $URL http://localhost:3399/v1/x`,
    `curl -X PATCH ${key} \${b:-https://shop.example} http://localhost:3399/v1/x`,
    // Without its end, or with many of them, Vecdo does not know which words these are.
    `curl -X PATCH ${key} \${b:+-d http://localhost:3399/v1/x`,
    `curl -X PATCH ${key} ${`\${b:+-d "$b"} `.repeat(9)} http://localhost:3399/v1/x`,
  ])
    expect(kindsOf(line), line).toEqual([elsewhere])
  expect(webRequests('curl', ['${b:+-d', '$b}', '${m:+-X', '$m}', 'shop.example']).map(({ method }) => method)).toEqual(
    expect.arrayContaining(['GET', 'POST', 'PUT']),
  )
})

test('a name that the line itself puts on this computer is this computer', () => {
  for (const line of [
    `H=x.localhost; curl --resolve "$H:33972:127.0.0.1" -X PUT ${key} "http://$H:33972/v1/x"`,
    `curl --resolve shop.example:443:127.0.0.1 -X PUT ${key} https://shop.example/v1/x`,
    `curl -k --resolve=+Shop.example:8443:[::1] -X PUT ${key} https://shop.example:8443/v1/x`,
    `curl --connect-to shop.example:443:localhost:8443 -X PUT ${key} https://shop.example/v1/x`,
    `curl --connect-to ::127.0.0.1:8443 -X PUT ${key} https://shop.example/v1/x`,
    `curl -X PUT ${key} http://x.localhost:33972/v1/x`,
  ])
    expect(kindsOf(line), line).toEqual([])
  for (const line of [
    `curl --resolve shop.example:443:10.0.0.4 -X PUT ${key} https://shop.example/v1/x`,
    `curl --resolve shop.example:443:$IP -X PUT ${key} https://shop.example/v1/x`,
    `curl --resolve shop.example:443:127.0.0.1,10.0.0.4 -X PUT ${key} https://shop.example/v1/x`,
    // Another port, another name, or one of two.
    `curl --resolve shop.example:80:127.0.0.1 -X PUT ${key} https://shop.example/v1/x`,
    `curl --resolve shop.example:443:127.0.0.1 -X PUT ${key} https://shop.example:8443/v1/x`,
    `curl --resolve other.example:443:127.0.0.1 -X PUT ${key} https://shop.example/v1/x`,
    `curl --resolve shop.example:443:127.0.0.1 -X PUT ${key} https://shop.example/x https://other.example/x`,
    `curl --resolve shop.example:443:127.0.0.1 --resolve shop.example:443:10.0.0.4 -X PUT ${key} https://shop.example/x`,
    // A server between them finds the name itself, and a name by a variable may be more than a name.
    `curl --resolve shop.example:443:127.0.0.1 -x proxy.example:80 -X PUT ${key} https://shop.example/v1/x`,
    `curl --resolve "$H:33972:127.0.0.1" -X PUT ${key} "http://$H:33972/v1/x"`,
    `curl --resolve shop.example:443:127.0.0.1 -X PUT ${key} https://shop.example@other.example/v1/x`,
    `curl --connect-to shop.example:443:other.example:443 -X PUT ${key} https://shop.example/v1/x`,
    `curl --connect-to other.example:443:localhost:8443 -X PUT ${key} https://shop.example/v1/x`,
    `curl -K settings.txt --resolve shop.example:443:127.0.0.1 -X PUT ${key} https://shop.example/v1/x`,
  ])
    expect(kindsOf(line), line).toEqual([elsewhere])
})

test('an address is known by what the line itself gives its variables', () => {
  for (const line of [
    `BASE=http://localhost:3399; curl -X PUT ${key} "$BASE/v1/x"`,
    `BASE='http://127.0.0.1:3399/v1'\ncurl -X DELETE ${key} \${BASE}/x`,
    `export API=http://localhost:3399; TOKEN=x; curl -X POST -d a=1 -H "Authorization: Bearer $TOKEN" $API/x`,
    `r() { curl -X "$1" ${key} "$BASE$2"; }; BASE=http://localhost:3399; r PATCH /x; r DELETE /y`,
    `for p in 3001 3002; do curl -X PUT ${key} "http://localhost:$p/x"; done`,
    `for u in http://localhost:3001 http://localhost:3002; do curl -X PUT ${key} "$u/x"; done`,
    `H=x.localhost; curl -X PUT ${key} "http://$H:33972/v1/x"`,
    `BASE=http://localhost:3399; http PUT $BASE/x a=b Authorization:x`,
    `cd app && BASE=http://localhost:3399 && r() { curl -X "$1" ${key} "$BASE$2"; } && r PUT /x && r PATCH /y`,
    `call() { local p="$1"; curl -X PUT ${key} "$BASE$p"; }\ncd app\nBASE=http://localhost:3399\nfor n in 1 2; do call "/x/$n"; done`,
  ])
    expect(kindsOf(line), line).toEqual([])
  for (const line of [
    `BASE=https://shop.example; curl -X PUT ${key} "$BASE/v1/x"`,
    // Each value that it may have counts.
    `BASE=http://localhost:3399; BASE=https://shop.example; curl -X PUT ${key} "$BASE/x"`,
    `for u in http://localhost:3001 https://shop.example; do curl -X PUT ${key} "$u/x"; done`,
    `BASE=http://localhost:3399; read BASE < where.txt; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; BASE=$1; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; BASE=$(cat where.txt); curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; printf -v BASE %s "$X"; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; . ./where.sh; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; source where.sh; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; eval "$(cat where.sh)"; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; declare -n N=BASE; N=https://shop.example; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; export BA""SE=https://shop.example; curl -X PUT ${key} "$BASE/x"`,
    `BASE=http://localhost:3399; export "B"ASE=$1; curl -X PUT ${key} "$BASE/x"`,
    `: "\${BASE:=http://localhost:3399}"; curl -X PUT ${key} "$BASE/x"`,
    `curl -X PUT ${key} "$BASE/x"`,
    // And the one that it had before, where the line may read that: a path that comes with a variable says it all then.
    `r() { curl -X "$1" ${key} "$BASE$2"; }; r PUT /x; BASE=http://localhost:3399; r PUT /y`,
    `curl -X PUT ${key} "$BASE$1"; BASE=http://localhost:3399`,
    `test -n "$X" && BASE=http://localhost:3399; curl -X PUT ${key} "$BASE$1"`,
    `(BASE=http://localhost:3399); curl -X PUT ${key} "$BASE$1"`,
    `BASE=http://localhost:3399 | cat; curl -X PUT ${key} "$BASE$1"`,
    `BASE=http://localhost:3399 & curl -X PUT ${key} "$BASE$1"`,
    `if test -n "$X"; then BASE=http://localhost:3399; fi; curl -X PUT ${key} "$BASE$1"`,
    `BASE=http://localhost:3399 curl -X PUT ${key} "$BASE$1"`,
    `x=$(BASE=http://localhost:3399; echo 1); curl -X PUT ${key} "$BASE$1"`,
    // What looks like an address of this computer, and is the name for one of another.
    `P=@shop.example/v1/x; curl -X PUT ${key} "http://localhost:3399$P"`,
    `H=localhost.shop.example; curl -X PUT ${key} "http://$H/v1/x"`,
  ])
    expect(kindsOf(line), line).toEqual([elsewhere])
  // What costs money or reaches people is found behind such a name too.
  expect(kindsOf('U=https://api.stripe.com/v1; curl -d amount=1 "$U/refunds"')).toEqual(['Pay, or move money?'])
})

test('a file of a repository on GitHub is only a file, also in a folder that is called like a hook', () => {
  const raw = 'https://raw.githubusercontent.com/acme/shop/main'
  for (const line of [
    `curl -sf ${raw}/deploy/refresh-token.ts | sed -n 1,20p`,
    `B=${raw}; curl -sf $B/server/deploy/github.ts; curl -sf $B/server/deploy/a.ts | grep -n "added\\|modified"`,
    'wget -qO- https://shop.example/docs/release/token',
  ])
    expect(kindsOf(line), line).toEqual([])
  for (const line of [
    'curl -s https://shop.example/api/deploy/x1',
    `curl -X POST ${raw}/deploy/x1`,
    'curl -s https://raw.githubusercontent.com.a.example/acme/shop/main/deploy/x1',
  ])
    expect(kindsOf(line), line).toEqual([elsewhere])
})
