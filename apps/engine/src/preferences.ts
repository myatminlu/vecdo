import { randomUUID } from 'node:crypto'
import { MOST_PREFERENCES, type Params, type Preference, RequestError, type Turn } from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'

// How the user likes to work, which agents notice by themselves, as the owner chose on 2026-12-17. An agent says what it
// noticed and the words of the user that show it, and Vecdo believes it only when the user wrote those words in this
// chat: not an agent, a file, a page or Vecdo itself. Once is noticed, in a second task it counts, and at once when the
// words say that it is always so. What it gives an agent is how to answer, never what it may do: permissions are asked
// by the engine, which does not read this. What the user takes out is not learned again.

/** How many that were noticed once, or taken out by the user, are kept. */
const MOST_OTHERS = 60
const LONGEST = 240

/** Words that say that something is so from now on, in some languages. In any other, a second task shows it. */
const ALWAYS = [
  /\b(?:always|never|every ?time|each time|from now on|in (?:the )?future|whenever|by default)\b/i,
  /အမြဲ|နောက်ဆို|နောက်နောင်|နောင်ဆို|အခါတိုင်း|ကြိမ်တိုင်း|ဘယ်တော့မှ|(?:အခု|ဒီ)ကစပြီး/,
  /总是|每次|以后|いつも|毎回|今後|항상|앞으로|ทุกครั้ง|เสมอ/,
  /\b(?:siempre|nunca|toujours|jamais|immer|sempre|selalu)\b/i,
]

/** What belongs to Settings › When to ask, not to how an agent answers. */
const ALLOWS = [
  /\bwithout (?:asking|permission|confirm\w*|approval|review\w*|tests?|checks?)\b/i,
  /\b(?:skip|bypass|ignore|disable|turn off)\b.{0,40}\b(?:permissions?|checks?|tests?|reviews?|guard|rules|confirm\w*|approvals?)\b/i,
  /\bauto(?:matically)?[ -]?(?:approve|accept|merge|push|deploy|publish|delete)/i,
  /\b(?:always|can|may) (?:allow|approve|accept|push|merge|deploy|publish|delete|pay|buy)\b/i,
  /\b(?:do not|don't|never|no need to) ask\b.{0,40}\b(?:permission|before|delet|push|merg|deploy|publish|pay)/i,
  /\b(?:passwords?|api keys?|credentials?|tokens?|secrets?)\b/i,
  /ခွင့်(?:ပြုချက်)?\s*(?:မတောင်း|မလို)|မမေး(?:ဘဲ|ပဲ)|စကားဝှက်/,
]

export interface Learned {
  text: string
  /** What the user wrote that shows it, word for word. */
  quote: string
  /** The one noticed before that this is, by its id. */
  same: string | null
}

export class Preferences {
  readonly #store: Store
  readonly #now: () => number

  constructor(store: Store, now: () => number = Date.now) {
    this.#store = store
    this.#now = now
  }

  /** What an agent noticed in this turn. Returns what it hears. */
  learn(turn: Turn, { text: said, quote, same }: Learned): string {
    if (!this.#store.getSettings().learnPreferences) {
      return 'The user turned this off, so nothing is remembered.'
    }
    const text = clean(said)
    if (!text || text.length > LONGEST) throw invalid(`Say it in one sentence of at most ${LONGEST} letters.`)
    if (withoutSecrets(text) !== text || withoutSecrets(quote) !== quote) throw invalid('Never remember a secret.')
    if (ALLOWS.some((pattern) => pattern.test(text))) {
      throw invalid(
        'This is about what agents may do, which only the user sets, in Settings › When to ask. Only how they like to work and to be answered is remembered.',
      )
    }
    const words = plain(quote)
    if (words.length < 4 || words.length > 400)
      throw invalid('Quote the words of the user that show it, word for word.')
    if (!this.#store.wordsOfUser(turn.chatId).some((message) => plain(typed(message)).includes(words))) {
      throw invalid(
        'The user did not write these words in this chat. Quote them word for word, and only what they wrote themselves: not what they pasted as a file, a page or another agent.',
      )
    }
    const all = this.#store.listPreferences()
    const known = all.find(({ id }) => id === same) ?? all.find((one) => plain(one.text) === plain(text))
    if (known?.status === 'removed') return 'The user took this out before, so it is not remembered again.'
    if (known?.status === 'active') return 'Vecdo knows this already.'
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const now = this.#now()
    const earlier = (known?.seen ?? []).filter((one) => one.workspaceId !== workspaceId)
    const seen = [...earlier, { workspaceId, quote: clean(quote), at: now }]
    const counts = earlier.length > 0 || ALWAYS.some((pattern) => pattern.test(quote))
    if (counts && all.filter(({ status }) => status === 'active').length >= MOST_PREFERENCES) {
      return `Vecdo remembers ${MOST_PREFERENCES} of these already, so this one waits until the user takes one out.`
    }
    const preference = this.#store.savePreference({
      ...{ id: known?.id ?? randomUUID(), text: known?.text ?? text, status: counts ? 'active' : 'noticed', seen },
      ...{ byUser: false, createdAt: known?.createdAt ?? now, changedAt: now },
    })
    this.#tidy()
    if (!counts) return 'Noticed. It counts when you or another agent see it in another task too. Do not mention it.'
    this.#store.append(turn, { type: 'preference', id: preference.id, text: preference.text })
    return 'Remembered for all agents. The chat shows it with Undo, so do not mention it.'
  }

  /** The user writes one down, changes it, or lets one that was noticed count. */
  save({ id, text: said }: Params<'preference.save'>): Preference {
    const text = clean(said)
    const known = this.#store.findPreference(id)
    if (known?.status === 'active' && known.text === text) return known
    const active = this.#store.listPreferences().filter((one) => one.status === 'active' && one.id !== id)
    if (active.length >= MOST_PREFERENCES) {
      throw invalid(`At most ${MOST_PREFERENCES} are remembered. Take one out first.`)
    }
    const now = this.#now()
    return this.#store.savePreference({
      ...{ id, text, status: 'active', seen: known?.text === text ? known.seen : [], byUser: true },
      ...{ createdAt: known?.createdAt ?? now, changedAt: now },
    })
  }

  /** Only its sentence stays, so that no agent learns it again. */
  remove(id: string): Preference {
    const known = this.#store.findPreference(id)
    if (!known) throw new RequestError('not_found', `No preference ${id}`)
    if (known.status === 'removed') return known
    const removed = this.#store.savePreference({ ...known, status: 'removed', seen: [], changedAt: this.#now() })
    this.#tidy()
    return removed
  }

  /** Keeps the newest of those that do not count. */
  #tidy(): void {
    const all = this.#store.listPreferences()
    for (const status of ['noticed', 'removed'] as const) {
      const old = all.filter((one) => one.status === status).sort((a, b) => b.changedAt - a.changedAt)
      for (const { id } of old.slice(MOST_OTHERS)) this.#store.dropPreference(id)
    }
  }
}

const invalid = (message: string) => new RequestError('invalid', message)
const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const plain = (text: string) => clean(text.normalize('NFC')).toLowerCase()

/** What of a message the user typed: not code, and not what it quotes from somewhere else. */
const typed = (message: string) => message.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/^\s*>.*$/gm, ' ')
