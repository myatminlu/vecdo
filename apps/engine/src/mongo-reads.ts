// What a script of mongosh may be made of, so that Vecdo knows that it only reads (`mongoEffect` in sql.ts).

/** What it may call, so that no word of JavaScript in it writes, like forEach(d => db.b.insertOne(d)). */
export const MONGO_READS =
  /^(find|findOne|countDocuments|estimatedDocumentCount|count|distinct|aggregate|getIndexes|stats|getCollection|getCollectionNames|getCollectionInfos|getName|getSiblingDB|limit|skip|sort|project|projection|toArray|pretty|explain|hint|maxTimeMS|batchSize|collation|comment|readPref|readConcern|hasNext|next|itcount|size|objsLeftInBatch|ObjectId|ISODate|Date|NumberLong|NumberInt|NumberDecimal|Long|Int32|Decimal128|UUID|Timestamp|print|printjson|dataSize|storageSize|totalIndexSize|totalSize|isCapped|serverStatus|version|hostInfo)$/

/** What gives data, whose names are data again, and what gives a database or a collection, whose names may do anything. */
const GIVES_DATA =
  /^(findOne|toArray|next|distinct|stats|getIndexes|getCollectionNames|getCollectionInfos|getName|count|countDocuments|estimatedDocumentCount|itcount|size|dataSize|storageSize|totalIndexSize|totalSize|serverStatus|hostInfo|version|hasNext|isCapped|objsLeftInBatch)$/
const GIVES_PLACE = /^(getCollection|getSiblingDB)$/
/** What makes a value, also behind `new`. */
const MAKES_VALUE = /^(Date|ObjectId|ISODate|UUID|Timestamp|NumberLong|NumberInt|NumberDecimal|Long|Int32|Decimal128)$/
const PLAIN_VALUE = /^(true|false|null|undefined|NaN|Infinity)$/
/** Not the names under which mongosh keeps its own things, like the collection of an explain(). */
const DATA_NAME = /^(?!_(?!id$|_v$))/

const SPACE = /\s*/y
const NAME = /[A-Za-z_$][\w$]*/y
const TEXT = /"(?:[^"\\\n\r]|\\[^xu\d\n\r])*"|'(?:[^'\\\n\r]|\\[^xu\d\n\r])*'/y
const NUMBER = /\d+(?:\.\d+)?(?:e-?\d+)?(?![\w$.])/y
const PATTERN =
  /\/(?![/*])(?:[^/\\[\n\r\u2028\u2029]|\\[^\n\r\u2028\u2029]|\[(?:[^\]\\\n\r\u2028\u2029]|\\[^\n\r\u2028\u2029])*\])+\/[a-z]*/y
/** Signs between two values. None of them gives a value another name, and none begins a remark. */
const SIGN = /[!=]==?|[<>]=?|&&|\|\||\/(?![/*])|[-*%?:]/y
const DEEPEST = 100

/**
 * Whether a script is only made of what Vecdo knows: calls of a database, a collection or what they gave, by a name of
 * `MONGO_READS` right before its (, data that stands there, and signs between them. So nothing in it gets another name,
 * no function stands there without being called, and no remark hides where something ends.
 */
export function isPlainMongo(script: string): boolean {
  let at = 0
  const afterSpace = (): number => {
    SPACE.lastIndex = at
    SPACE.exec(script)
    return SPACE.lastIndex
  }
  const take = (word: RegExp | string): string | null => {
    const from = afterSpace()
    let found: string | null = null
    if (typeof word === 'string') found = script.startsWith(word, from) ? word : null
    else {
      word.lastIndex = from
      found = word.exec(script)?.[0] ?? null
    }
    if (found !== null) at = from + found.length
    return found
  }
  /** Values with a comma between them, until `end`. */
  const values = (end: string, deep: number): boolean => {
    while (take(end) === null) {
      if (!sum(deep)) return false
      if (take(',') === null) return take(end) !== null
    }
    return true
  }
  /** The names of an object with their values: no function, nothing that another object has, and no name that is made. */
  const pairs = (deep: number): boolean => {
    while (take('}') === null) {
      if ((take(NAME) ?? take(TEXT) ?? take(NUMBER)) === null || take(':') === null || !sum(deep)) return false
      if (take(',') === null) return take('}') !== null
    }
    return true
  }
  /** What stands behind `db`. It ends in a call that reads, or in data that one gave. */
  const chain = (deep: number): boolean => {
    let gives: 'place' | 'cursor' | 'data' = 'place'
    for (;;) {
      if (take('.') !== null) {
        const name = take(NAME)
        if (name === null) return false
        if (take('(') !== null) {
          if (!MONGO_READS.test(name) || !values(')', deep)) return false
          // An explain() of a collection is no data yet: it waits for what it is to explain.
          const isData: boolean = GIVES_DATA.test(name) || (name === 'explain' && gives === 'cursor')
          gives = GIVES_PLACE.test(name) ? 'place' : isData ? 'data' : 'cursor'
        } else if (gives === 'cursor' || (gives === 'data' && !DATA_NAME.test(name))) return false
      } else if (gives === 'data' && take('[') !== null) {
        if ((take(TEXT) ?? take(NUMBER)) === null || take(']') === null) return false
      } else return gives !== 'place'
    }
  }
  const value = (deep: number): boolean => {
    if (deep > DEEPEST) return false
    if (take(TEXT) !== null || take(PATTERN) !== null) return true
    if (take('-') !== null) return take(NUMBER) !== null
    if (take(NUMBER) !== null) return true
    if (take('[') !== null) return values(']', deep + 1)
    if (take('{') !== null) return pairs(deep + 1)
    if (take('(') !== null) return values(')', deep + 1)
    const name = take(NAME)
    if (name === 'db') return chain(deep + 1)
    const made = name === 'new' ? take(NAME) : name
    if (made === null) return false
    if (MAKES_VALUE.test(made)) return take('(') !== null && values(')', deep + 1)
    return name !== 'new' && PLAIN_VALUE.test(made)
  }
  const sum = (deep: number): boolean => {
    do {
      if (!value(deep)) return false
    } while (take(SIGN) !== null)
    return true
  }
  while (afterSpace() < script.length) {
    if (take(';') !== null || take(',') !== null) continue
    const from = at
    if (take(NAME) === 'show') {
      if (take(NAME) === null) return false
      continue
    }
    at = from
    if (!sum(0)) return false
  }
  return true
}
