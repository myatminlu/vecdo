import { asksNothing, closed, isQuestion, plainly } from './vecdo-bot-owner.ts'

// Whether the user asks for Docker themselves, for the tool `open_docker` (open-docker.ts). It goes by the form of what
// they wrote: in English a part of a sentence that begins with the verb, like "open Docker", in Burmese one that ends with
// it. A question, a remark and what puts it off ask for nothing, and neither does what Vecdo cannot tell for sure: that
// costs them no more than these two words, while else the app would open after "Is Docker running?".

const either = (all: string[], flags = '') => new RegExp(all.join('|').normalize('NFC'), flags)

/** The app, and what runs in it. What goes on after it, like the Dockerfile or docker-compose.yml, is something else. */
const APP = '(?:docker(?: (?:desktop|engine))?|orbstack|rancher(?: desktop)?|ဒေါ့?ကာ)'
const NAME = `(?:${APP}|containers?)(?: (?:app|compose|containers?))?`

/** That it is closed or needed says why it is to be opened, or when, and what "it" is in the words right after. */
const SHUT = either(
  [
    String.raw`(?: (?:if|when|in case) (?:it|they))?(?:'s| is| are| was| were)(?: (?:still|now))? (?:closed|stopped|off|down|not (?:open|up|running|started))(?: yet)?\b`,
    String.raw`(?: (?:if|when|in case) (?:it|they))? (?:isn't|aren't|wasn't) (?:open|up|running|started)(?: yet)?\b`,
    String.raw` ?(?:ပိတ်|ရပ်|မပွင့်|မဖွင့်)[\u1000-\u109f]{0,12}?(?:ရင်|လို့|တယ်|ပြီ|ဘူး)`,
    ' ?လို(?:အပ်)?(?:နေ|လာ|ပါ)*(?:ရင်|လို့|တယ်|ပြီ)',
  ],
  'g',
)
const CUT = '¦'
/** That it is needed is no condition: nobody would open it else. */
const NEEDED = /\b(?:if|when) (?:it is )?(?:needed|necessary|you need (?:it|to))\b/g

const KINDLY = '(?:(?:please|pls|just|now|first|also|ok|okay|yes|hi|hey|vecdo|and|then|so|but) )*'
const FIRST = `^${KINDLY}(?:(?:(?:can|could|would|will) you|you (?:can|may|should)|i (?:want|need) you to|go ahead and) ${KINDLY})?`
/** A few words before the name, like in "the database container", but not like in "the settings of Docker". */
const SOME = String.raw`(?:(?!(?:no|not|of|about|in|on|with|without|for|from|to|that|which|or|\w+ing) )[\w'-]+ ){0,4}`
const REST = String.raw`(?: (?:again|now|please|pls|first|here|up|too|for|to|because|of|before)\b.*)?$`
const opened = (it: string) => [
  `${FIRST}(?:(?:re-?)?(?:open|start|launch)|run|(?:turn|switch) on|(?:bring|fire|spin) up) ${it}${REST}`,
  `${FIRST}(?:turn|switch|bring|get) ${it} (?:on|up|back up|running|started)${REST}`,
]
const IT = either(opened('(?:it|them)'))
const ASKS = either([
  ...opened(`${SOME}${NAME}`),
  `${FIRST}make sure (?:that )?${SOME}${NAME} (?:is|are) (?:open|up|running)${REST}`,
  // What they want to run in it needs it.
  `${FIRST}run docker[ -]compose(?: .*)?$`,
  String.raw`${FIRST}(?:run|start) (?:(?!(?:about|that|which|what|\w+ing) )\S+ ){1,6}?(?:in|inside|with|using) ${APP}${REST}`,
])
/** What puts it off, or ties it to something else. */
const LATER = /\b(?:if|when|whenever|once|after|until|unless|later|tomorrow|tonight|soon|maybe|perhaps)\b|\bat \d/

/** What stands between the name and the verb, and then how it ends when it is to be done. */
const BETWEEN = '(?:ကို|က|တွေ|များ|လေး|ကြီး|ထဲ|မှာ|နဲ့|လည်း|ပဲ|မင်း|အခု|ခု|အရင်|ပြန်| )*'
const VERB = '(?:ဖွင့်|စတင်|(?:စ|(?:open|start|run|launch) ?(?:လုပ်)?)(?=ပေး|လိုက်|ပါ|ထား))'
const DO = '(?:ပေး|လိုက်|ထား|ပါ|တော့|ဦး|အုံး|နော်|လေ|ကွာ|(?:ခင်)?ဗျာ?|ရှင့်?)*(?:(?:လို့ရ|နိုင်)?မ?လား)?$'
/** "Open it and …", where the rest asks for something too. */
const AND_DO = '(?:လိုက်|ပေး)?ပြီး(?:တော့)?(?:(?!ပိတ်|ရပ်|လို့|တာ|တယ်|ဘူး|မယ်).)+?(?:ပေး|လိုက်|လုပ်|ပါ|ဦး|အုံး|နော်)$'
const IT_MY = either([`^${BETWEEN}${VERB}(?:${DO}|${AND_DO})`])
const ASKS_MY = either([String.raw`(?<![\w.-])${NAME}${BETWEEN}${VERB}(?:${DO}|${AND_DO})`])

const ELSEWHERE = either([
  String.raw`\bssh\b|\b(?:on|at|in|to) (?:\w+ ){0,2}(?:server|vps|cluster)\b`,
  '(?:server|vps|ဆာဗာ) ?(?:ပေါ်|မှာ|ထဲ)',
])
const NAMED = either([
  `${NAME}${BETWEEN}${CUT}$`,
  `^${KINDLY}(?:(?:if|when) )?(?:i|we|you|they|the (?:tests?|checks?)) needs? ${SOME}${NAME}$`,
])
/** What takes it back, and says nothing else. */
const TAKES_BACK = either([
  '^(?:no|nope|(?:no )?wait|stop|never ?mind|hold on|hang on|(?:cancel|forget|leave) (?:it|that))$',
  `^(?:no |please )?(?:do not|don't|not)(?: (?:do|open|start))?(?: (?:it|them|that|this|yet|now|${APP}))*$`,
  String.raw`^(?:${APP}${BETWEEN})?(?:ခဏ|နေဦး|နေအုံး|ရပ်|မ(?:လုပ်|ဖွင့်|လို|ဟုတ်))[\u1000-\u109f]{0,12}$`,
])

/** The parts of a sentence. Burmese often has only a space after one that asks for something. */
const PARTS = either(['[,;:၊–]', `(?<=${CUT})`, ' (?:and|then|but|so)(?= )'])
const ENDS = either(['(?<=ပါ|ဦး|အုံး|နော်) (?=[က-အ])(?!လို့|ဆို|တဲ့|ဟု|တယ်|မယ်|မလား|လား|ဦး|နော်|တော့|ဗျ|ခင်ဗျ|ရှင်)'], 'g')
/** So much of a part is read. */
const LONGEST = 200

/**
 * Whether the user asks to open Docker, to start its containers or to run something in it, in words of their own. In a
 * chat of This computer nothing opens it without that, and elsewhere it then opens also when they had closed it before.
 */
export function asksForDocker(words: string): boolean {
  let asked = false
  /** Whether they said just now that Docker is closed, so that "open it" is about that. */
  let named = false
  const plain = plainly(words)
    .replace(/[`*]/g, '')
    .replace(/[^\S\n]+/g, ' ')
  for (const sentence of plain.split(/(?<=[.!?])(?= )|(?<=။)|\n+/)) {
    const all = closed(sentence.replace(ENDS, ','))
    let tied = isQuestion(all) || ELSEWHERE.test(all)
    for (const part of all.replace(SHUT, CUT).replace(NEEDED, ',').split(PARTS)) {
      const said = part.slice(0, LONGEST).replace(/^[ \d.)#•-]+|[ .!?။]+$/g, '')
      if (said === '') continue
      const own = said.replace(CUT, '').trim()
      const english = (ASKS.test(own) || (named && IT.test(own))) && !LATER.test(own)
      const burmese = (ASKS_MY.test(own) || (named && IT_MY.test(own))) && !asksNothing(own)
      if (!tied && (english || burmese)) asked = true
      else if (TAKES_BACK.test(own)) asked = false
      named = NAMED.test(said)
      tied ||= !named && LATER.test(own)
    }
  }
  return asked
}
