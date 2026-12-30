import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'

// What looks as if it only read, and writes, changes or sends something: each beside its like that does only read.

const TASK = '/tmp/shop'
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
const isAsked = (line: string) => concernsOf(line, [TASK], TASK).some(({ told }) => !told)
const onServer = (line: string) => isAsked(`ssh shop-1 ${quoted(line)}`)
const inMongo = (script: string) => isAsked(`mongosh mongodb://db.example.com/shop --eval ${quoted(script)}`)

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

test('a script of mongosh calls nothing in a way that no list of names sees', () => {
  tells(inMongo, {
    hides: [
      ...['db.a.find(),db.a.drop?.()', 'db.a.find(),db.a.updateMany?.({}, {$set: {b: 1}})', 'db.a.find(),db?.a.drop'],
      ...['db.a.find(),db.a.drop/**/()', 'db.a.find(),db.a.drop//x\r()', 'db.a.find(),db.a.drop//x\u2028()'],
      // Without a ( behind its name.
      ...['db.a.find(),new db.a.drop', 'db.a.find(),-{__proto__: db.a, valueOf: db.a.drop}'],
      'db.a.find(),{then: db.getSiblingDB("b").a.drop}',
      // Under the name of one that only reads.
      ...['db.a.find(),db.a.find=db.a.drop,db.a.find()', 'db.a.find(),{...db.a,find:db.a.drop}.find()'],
      ...['db.a.find(),[...{...db.a,[Symbol.iterator]:db.a.drop}]', 'db.a.find(),db.a.drop<!--find\r()'],
      ...['db.a.find(),db.a.drop', 'db.a.find(),{find: db.a.drop}', 'db.a.find(),{get x() {}}', 'db.a.find(),db'],
      ...['db.a.find(),db.a.explain()._collection.drop', 'db.a.find(),(db.a).drop', 'db.a.find()\n--> x'],
    ],
    reads: [
      ...[
        'db.a.find({"address.city": "x"}).limit(5)',
        'db.a.findOne({}).name',
        'db.a.find({url: "https://a.example"})',
      ],
      ...['db.a.countDocuments({at: {$gt: new Date("2026-01-01")}})', 'db.a.find({state: "new"}).count()'],
      ...['db.a.find({name: /^x\\/y[/]z/i}, {_id: 0,}).sort({at: -1}).limit(5)', "db.a.find({t: 'then a new one'})"],
      'db.a.aggregate([{$match: {a: {$in: [1, 2]}}}, {$group: {_id: "$b", n: {$sum: 1}}}]).toArray()',
      ...['db.a.find().explain("executionStats").executionStats.nReturned', 'show collections'],
      ...['db.a.stats().size / 1024 > 5 ? 1 : 0; db.b.countDocuments()', 'db.getCollection("a-b").find()'],
      'db.a.findOne({_id: ObjectId("5f")}).items[0]["name"]',
    ],
  })
})
