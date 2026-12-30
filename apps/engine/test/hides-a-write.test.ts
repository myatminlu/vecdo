import { expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { concernsOf } from '../src/policy.ts'

// What looks as if it only read, and writes, changes or sends something: each beside its like that does only read.

const TASK = '/tmp/shop'
// No server of a database runs on this computer, whatever listens there.
probe.listener = () => null
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
const isAsked = (line: string) => concernsOf(line, [TASK], TASK).some(({ told }) => !told)
const onServer = (line: string) => isAsked(`ssh shop-1 ${quoted(line)}`)

/** Nothing of `hides` goes by itself, and all of `reads` does. */
function tells(asked: (line: string) => boolean, { hides, reads }: { hides: string[]; reads: string[] }): void {
  expect(hides.filter((line) => !asked(line))).toEqual([])
  expect(reads.filter((line) => asked(line))).toEqual([])
}

test('curl looks at pages alone, and speaks to no other service', () => {
  tells(onServer, {
    hides: [
      ...[
        'curl -s gopher://localhost:6379/_FLUSHALL',
        'curl dict://localhost:6379/flushall',
        'curl telnet://localhost:25',
      ],
      // From the first name of a server it guesses what to speak.
      ...['curl dict.localhost:6379/flushall', 'curl -s SMTP.a.example', 'curl ftp.a.example/x'],
      // A line of its own for a service that reads each line by itself.
      ...["curl -H 'a: b\r\nflush_all' http://localhost:11211", "curl -A 'a\nflush_all' http://localhost:11211"],
    ],
    reads: [
      ...['curl -s http://localhost:8080/health', 'curl localhost:3000/health', 'curl -sI HTTPS://shop.example/a'],
      ...['curl -s 127.0.0.1:9000', "curl -s '[::1]:3000/x'", "curl -H 'Accept: text/html' dictionary.example"],
    ],
  })
})

test('a print of awk goes on in the next line, and no brackets hide one', () => {
  tells(onServer, {
    hides: [
      `awk '{print $1,\n$2 > "/srv/x"}' a`,
      `awk '{print $1 &&\n$2 > "/srv/x"}' a`,
      `awk '{print $1 ||\n\n$2 > "/srv/x"}' a`,
      `awk '{print $1 ? 1 :\n$2 > "/srv/x"}' a`,
      `awk '{print $1, # both\n$2 > "/srv/x"}' a`,
      `awk '{print $1,\n# both\n$2 > "/srv/x"}' a`,
      // The signs of a remark, or of a pattern, end no print.
      ...[`awk '{print $1, # }\n$2 > "/srv/x"}' a`, `awk '{print $1, # a; b\n$2 > "/srv/x"}' a`],
      ...["awk -v f=/srv/x '{print 1 + /;/ > f}' a", "awk -v f=/srv/x '{if (x) /a,/; print 1 > f; y = 1/2}' a"],
      `awk '/[[:space:]/"]/ {print 1 > "/srv/x"} /"/ {}' a`,
    ],
    reads: [
      ...[`awk '{print $1,\n$2}\n$3 > 5 {print $3}' a`, `awk '{print $1\nif ($2 > 5) print $2}' a`],
      ...[`awk '/[[:space:]]x[^"]/ {print $1}' a`, `awk 'NR > 1 {print $1, $2}' a`],
      ...["awk '{s += $1} END {print (s + 1) / NR}' a", "awk '{if ($1 > 5) /x/; n++} END {print n++ / 2}' a"],
      ...["awk '$1 ~ /x/ && !/y/ {print $1 - /z/}' a", `awk '/a/,/b/ {print $NF/2, "x"}' a`],
    ],
  })
})

test('sed takes no brackets in which one of them sees the end of a pattern and another does not', () => {
  tells(onServer, {
    hides: [
      ...["sed 's/[/]/p;s/w /srv/g' a", "sed 's/[[:space:]/]/p;s/w /srv/g' a", "sed '/[/]/p;s/w /srv/g' a"],
      ...["sed 's|[|]|p;s|w |srv|g' a", "sed 's:[[:space:]]:p;s:w :srv:g' a", "sed 's/[]/]/p;s/w /srv/g' a"],
    ],
    reads: [
      ...["sed 's/[0-9][0-9]*/N/g' a", "sed -n '/[[:space:]]x/p' a", "sed 's|[^/]*$||' a"],
      ...["sed 's#[[:space:]]*#[x]#' a", "sed 's/\\[x\\]/[y]/;s/a/b/' a"],
    ],
  })
})

test('every script of mongosh to a server elsewhere is asked, also one that only reads', () => {
  const reads = `--eval 'db.a.find()'`
  const mongosh = 'mongosh mongodb://db.example.com/shop'
  const script = (text: string) => `${mongosh} --eval ${quoted(text)}`
  tells(isAsked, {
    hides: [
      ...[`${mongosh} ${reads}`, script('db.a.countDocuments({b: 1})'), script('show collections')],
      ...[`mongo db.example.com/shop --quiet ${reads}`, `mongosh "$MONGO_URL" ${reads}`, `mongosh ${reads}`],
      ...[`ssh shop-1 ${quoted(`mongosh ${reads}`)}`, `ssh shop-1 ${quoted(`docker exec db mongosh ${reads}`)}`],
      // The same in JavaScript, which has too many ways to say it.
      ...[script('db.a.find(),db.a.drop?.()'), script('db.a.find(),db.a.find=db.a.drop,db.a.find()')],
      script('db.a.find()\r{}/"/,db.a.find=db.a.drop,db.a.find()//"'),
      // A file behind the address or in its place, also one that only the shell puts there.
      ...[`${mongosh} wipe.mongodb ${reads}`, `mongosh wipe.txt --host db.example.com ${reads}`],
      ...[`mongosh {mongodb://db.example.com/shop,wipe.js} ${reads}`, `mongosh {--port,27018,wipe.js} ${reads}`],
      ...[`mongosh wipe.j? ${reads}`, `mongosh wipe.* ${reads}`, `mongosh $A ${reads}`, `mongosh $(cat a) ${reads}`],
      ...[`F=wipe.js; mongosh "$F" --port 27018 ${reads}`, `set -- wipe.js; mongosh "$@" ${reads}`],
    ],
    reads: [],
  })
})

test('a client of a database gets no file that hides in what the shell makes of a word', () => {
  tells(isAsked, {
    hides: [
      ...[`PSQLRC=/tmp/x psql -h db.example.com -c 'select 1'`, `HOME=/tmp/h psql -h db.example.com -c 'select 1'`],
      ...[`export HOME=/tmp/h; mysql -h db.example.com -e 'select 1'`],
      ...[`psql -h db.example.com {-f,wipe.sql} -c 'select 1'`, `psql {-h,db.example.com,-f,wipe.sql} -c 'select 1'`],
      ...[`mysql -h db.example.com {--init-command='drop table a',-e} 'select 1'`],
      ...[`sqlcmd {-S,db.example.com,-i,wipe.sql} -Q 'select 1'`],
      ...[`f() { psql -h db.example.com "$@" -c 'select 1'; }; f -f wipe.sql`, `psql -h a.example $* -c 'select 1'`],
      ...[`set -- -f wipe.sql; psql -h db.example.com "$@" -c 'select 1'`, `mysql -h a.example $(cat a) -e 'select 1'`],
      ...[`A=(-f wipe.sql); psql -h db.example.com "\${A[@]}" -c 'select 1'`],
      ...[`for A in '-f wipe.sql'; do psql -h db.example.com $A -c 'select 1'; done`],
      ...[`for A in --file=wipe.sql; do psql -h db.example.com "$A" -c 'select 1'; done`],
    ],
    reads: [
      ...[`for d in a b; do psql -h db.example.com -d $d -c 'select 1'; done`, `psql "$DATABASE_URL" -c 'select 1'`],
      ...[`U=$(cat url.txt); psql "$U" -c 'select 1'`, `psql -h db.example.com -U $(whoami) -c 'select 1'`],
      ...[`psql -h db.example.com -c 'select 1'`, `psql {-h,db.example.com} -c 'select 1'`],
      `PGOPTIONS='-c statement_timeout=5s' psql -h db.example.com -c 'select 1'`,
    ],
  })
})
