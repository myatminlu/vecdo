import { basename, isAbsolute, resolve } from 'node:path'
import { repositoryOf } from './github.ts'
import { madeOf } from './known-words.ts'
import {
  ABC,
  BLANKS,
  cutEnd,
  DOTTED,
  endOf,
  folded,
  hasOne,
  type Letters,
  lettersOf,
  nextOf,
  PLAIN,
  setOf,
  standsBetween,
} from './letters.ts'
import { gitFolders } from './policy.ts'
import { isShared, isVecdos, mayGoLive, type Push, unsaidOf, type WrittenRef } from './pushes.ts'
import { branchesIn } from './refs.ts'
import { repositoryNamed } from './remotes.ts'
import { namesPlace, type Own, type Place, placesTo } from './step-names.ts'
import { inLine } from './vecdo-bot-lines.ts'

// Whether what the user wrote names what a push writes, and where. Who wants the fix of the CI on GitHub means one branch
// of one repository, and an agent that text from outside fooled may push another one with nearly the same name, or push
// onto the main branch, or to another server. So the names are compared letter by letter with what they typed, with what
// they picked, and with the question that they answered. A branch that others work on too, like main, has to stand in what
// they typed or picked: neither a question of an agent nor the check lets one of these go. What nobody can tell from the
// line goes by no words at all, until they saw exactly that line and said yes to it (left-steps.ts).
//
// Nothing here finds that they want it. It says what surely is something else than they mean, and what the independent
// check has to know of the rest.

/** A repository of the project where the user has it, which no agent in the data guard writes. */
export interface Copy {
  folder: string
  repository: string
}

/** A push, with what Vecdo knows besides its line. */
export interface KnownPush extends Push {
  /** The branches of its repository, and of the user's own copy of that, with all that it writes: each by its whole name. */
  refs: ReadonlySet<string>
  /** How people call these for short: what stands behind a folder in their names, like runners of ci/runners. */
  ends: ReadonlySet<string>
  /** Those of them that a server takes for its main one. */
  mains: ReadonlySet<string>
  /** The user's own copy of each repository to which it goes says which one that is there. */
  hasMain: boolean
  /** The letters of which such a name is made. */
  letters: Letters
  /** The addresses to which it goes that are no repository of the project. */
  places: readonly Place[]
  /** Those that are one, but another one than that of which it is a copy. */
  crosses: readonly Place[]
  /** Vecdo knows which repositories are of the project, so it can tell another one. */
  isKnown: boolean
  /** The folders of the project of whose repository it goes to, by their names. */
  folders: readonly string[]
  /** Those of the other repositories of the project. */
  others: readonly string[]
}

/** What of a message may name a push: what they typed, what they picked, and what they answered with it. */
export interface Naming {
  byHand: string
  picks: readonly string[]
  seen: readonly string[]
  answers?: string | null | undefined
}

/** Nobody oversees more branches than this in one line. */
const MOST_WRITTEN = 20
/** So many of the other repositories of a project the check hears of. */
const MOST_TOLD = 10
const HEADS = 'refs/heads/'
const TAGS = 'refs/tags/'
/** What a name may have besides plain letters (`isRefName`), which counts as a part of one only where one is written so. */
const RARE = [...'+@#=,']

/** All ends of a name behind its folders. */
const endsOf = (name: string): string[] =>
  name.split('/').flatMap((_, n, all) => (n === 0 ? [] : [all.slice(n).join('/')]))
const wholeOf = ({ name, isTag }: WrittenRef): string => `${isTag ? TAGS : HEADS}${name}`

/** Where the git of a repository on this computer lies. `null`: a path is none, but at most in one. */
function gitAt(path: string): string | null {
  const found = gitFolders(path)
  return found !== null && [found.top, found.common].includes(resolve(path)) ? found.common : null
}

/**
 * What Vecdo knows of the pushes of a step, `null` for more than anybody oversees. `copies`: the repositories of the
 * project where the user has them. What an agent makes in its own only adds a name, by which less goes and never more.
 */
export function knownPushes(pushes: readonly Push[], own: Own, copies: readonly Copy[]): KnownPush[] | null {
  if (pushes.reduce((sum, { writes }) => sum + (writes?.length || 1), 0) > MOST_WRITTEN) return null
  const read = new Map<string, ReturnType<typeof branchesIn>>()
  const branchesOf = (folder: string) => {
    const common = gitFolders(folder)?.common
    const none = { names: new Set<string>(), mains: new Set<string>() }
    const known = read.get(folder) ?? (common ? branchesIn(common) : none)
    read.set(folder, known)
    return known
  }
  /** The repositories of the project that addresses mean: on their server, or the very folder of the user. */
  const copiesOf = (addresses: readonly string[]): Copy[] => {
    const gits = new Set(addresses.flatMap((address) => (isAbsolute(address) ? (gitAt(address) ?? []) : [])))
    const named = new Set(addresses.map((address) => repositoryNamed(repositoryOf(address) ?? '')))
    const isMeant = ({ folder }: Copy) => gits.size > 0 && gits.has(gitAt(folder) ?? '')
    return copies.filter((copy) => named.has(copy.repository) || isMeant(copy))
  }
  const isAmong = (some: readonly Copy[], one: Copy) => some.some(({ repository }) => repository === one.repository)
  return pushes.map((push) => {
    const { folder, isOfTask, to, by, remotes = [] } = push
    const [same, origins] = [copiesOf(to ?? []), copiesOf(remotes)]
    const strange = origins.length === 0 ? [] : same.filter((copy) => !isAmong(origins, copy))
    const crosses = strange.map((copy) => {
      const text = to?.find((address) => copiesOf([address]).includes(copy)) ?? copy.repository
      return { text, ways: [text, basename(copy.folder), basename(copy.repository)], repository: copy.repository }
    })
    const all = [folder, ...same.map((copy) => copy.folder)].map(branchesOf)
    const names = new Set(all.flatMap((one) => [...one.names]))
    const writes = push.writes ?? []
    const from = writes.flatMap((written) => (written.from === undefined ? [] : [`${HEADS}${written.from}`]))
    const written = writes.map(({ name }) => name).join('')
    return {
      ...push,
      refs: new Set([...[...names].map((name) => `${HEADS}${name}`), ...writes.map(wholeOf), ...from]),
      ends: new Set([...names].flatMap(endsOf)),
      mains: new Set(all.flatMap((one) => [...one.mains])),
      hasMain: same.length > 0 && same.every((copy) => branchesOf(copy.folder).mains.size > 0),
      letters: new Set([...DOTTED, '/', ...RARE.filter((letter) => written.includes(letter))]),
      // By a name of its own checkout it goes where the settings of the user say, and the line has that name.
      places: isOfTask && by !== undefined ? [] : placesTo(to ?? [], own),
      crosses,
      isKnown: own.repositories.length > 0,
      folders: same.map((copy) => basename(copy.folder)),
      others: [...new Set(copies.filter((copy) => !isAmong(same, copy)).map((copy) => basename(copy.folder)))],
    }
  })
}

const list = (all: readonly string[]): string => all.map((one) => `“${inLine(one, 200)}”`).join(', ')
const kindOf = ({ isTag }: WrittenRef): string => (isTag ? 'tag' : 'branch')
const TOO_MANY = 'It pushes more branches in one line than anybody oversees.'

/**
 * Why words cannot ask for these pushes, for the user. `null`: they may. `isOrder`: what they typed says what is done, and
 * not only yes. `isOlder`: its agent read text from outside after it. `hasLine`: the very command stands in what they wrote.
 */
export function whyNotPushed(
  pushes: readonly KnownPush[] | null,
  one: Naming,
  how: { isOrder: boolean; isOlder: boolean; hasLine: boolean },
): string | null {
  if (pushes === null) return TOO_MANY
  const texts = textsOf(one)
  for (const push of pushes) {
    const { to, writes, places, crosses, isKnown } = push
    if (to === null || writes === null) {
      // What nobody can tell from the line they wrote themselves then, and the check hears that.
      if (how.hasLine) continue
      return unsaidOf(push)[0] ?? ''
    }
    const words = namesIn(one, push)
    for (const written of writes) {
      const why = whyNotWritten(push, written, { words, picks: one.picks }, how.isOrder)
      if (why !== null) return why
    }
    const isTold = (place: Place) => how.isOrder && !how.isOlder && (place.isMild || !isKnown)
    // What is of the backend has no business in the repository of the app, but where they say so.
    const place = [...places, ...crosses].find((place) => !isTold(place) && !namesPlace(texts.join('\n'), place))
    if (place) return `It goes to “${inLine(place.text, 200)}”, which your words do not name.`
  }
  return null
}

/** All that may name something, what they mean most surely first. */
const textsOf = ({ byHand, picks, seen, answers }: Naming): string[] => [
  byHand,
  picks.join('\n'),
  seen.join('\n'),
  answers ?? '',
]

function whyNotWritten(
  push: KnownPush,
  written: WrittenRef,
  { words, picks }: { words: readonly (readonly Word[])[]; picks: readonly string[] },
  isOrder: boolean,
): string | null {
  const what = `It writes the ${kindOf(written)} “${written.name}”`
  const [typed = [], picked = [], seen = [], before = []] = words
  const names = (some: readonly Word[]) => isNamed(some, written, push)
  const isOrdered = () => picks.some((label) => isOrderOf(label, push) && names(wordsOf(label, push, true)))
  if (isOfOthers(written, push) && !names(typed) && !isOrdered())
    return `${what}, which others work on too, and you did not name it yourself.`
  if (isOrder) {
    if (names(typed)) return null
    const other = typed.find((word) => isOther(word, written, push))
    if (other) return `${what}, and you named “${inLine(other.text, 200)}”.`
  }
  // An order that names none is about what they answered with it. What an agent only said before that, the check reads.
  const near = [typed, picked, seen, ...(isOrder ? [] : [before])].find((some) => namesAny(some, push))
  if (near ? names(near) : isOrder) return null
  return `${what}, which your words do not name.`
}

/** Whether others work on a branch too, by its name or because a server takes it for its main one. */
const isOfOthers = ({ name, isTag }: WrittenRef, { mains }: KnownPush): boolean =>
  !isTag && (isShared(name) || mains.has(name))

/** Whether pushes surely write nothing but branches on which nobody else works: no tag, and nothing that Vecdo cannot tell. */
export function areApart(pushes: readonly KnownPush[] | null): boolean {
  const isApart = (push: KnownPush) => {
    const { to, writes } = push
    if (to === null || writes === null || writes.length === 0) return false
    return writes.every((written) => !written.isTag && !isOfOthers(written, push))
  }
  return pushes !== null && pushes.length > 0 && pushes.every(isApart)
}

/**
 * Whether a push from another repository than the checkout of its task, like from the backend that lies in its folder,
 * surely takes only work of the task to the project: `own` onto the branch that the task has there too, `apart` onto any
 * other on which nobody else works and from which nothing goes live. An agent writes the settings of such a repository, so
 * where it goes and what is the main branch there the user's own copy has to say. `null`: Vecdo cannot tell.
 */
export function workOf(push: KnownPush, branch: string): 'own' | 'apart' | null {
  const { to, writes, places, crosses, folders, more = [], hasMain } = push
  const isOfProject = folders.length > 0 && places.length === 0 && crosses.length === 0
  if (!isOfProject || to?.some(isAbsolute) !== false || more.length > 0 || !areApart([push])) return null
  const names = writes?.map(({ name }) => name) ?? []
  if (names.every((name) => name === branch) && (hasMain || isVecdos(branch))) return 'own'
  return hasMain && !names.some(mayGoLive) ? 'apart' : null
}

/** A word that may be the name of a branch. */
interface Word {
  text: string
  /** It is what goes there and not where, like one in one:two. */
  isLeft: boolean
  /** Nothing but a name is written so: with a letter and a sign, like ci/runners or v2, or alone in quotes. */
  isName: boolean
  /** It may be one all the same, though every sentence may have it too, because all around it is theirs or known. */
  mayBe: boolean
}

const ENDS_SENTENCE = lettersOf('.,')
const DASH = lettersOf('-')
const QUOTES = lettersOf('`"\'“”‘’')
/** With one of these beside its letters a word is a name, and none of a sentence. */
const OF_ONE = lettersOf('/-_.0123456789')
const isSigned = (word: string): boolean => hasOne(word, OF_ONE) && hasOne(word, ABC)

/**
 * The words of a text that are made of such letters as the names of branches, each as long as it goes. Of what an agent
 * wrote a plain word is no name, because it can give a branch the name of any word that stands there.
 */
function wordsOf(text: string, { letters }: KnownPush, isTheirs: boolean): Word[] {
  const words: Word[] = []
  for (let at = nextOf(text, letters); at < text.length; at = nextOf(text, letters, at)) {
    const isQuoted = QUOTES.has(text[at - 1] ?? '')
    // No name begins with a dash, but a line of a list may.
    const from = endOf(text, DASH, at)
    at = endOf(text, letters, from)
    const word = cutEnd(text.slice(from, at), ENDS_SENTENCE)
    if (word === '') continue
    const isName = isSigned(word) || (isQuoted && QUOTES.has(text[at] ?? ''))
    const isLeft = text[at] === ':' && PLAIN.has(text[at + 1] ?? '')
    words.push({ text: word, isLeft, isName, mayBe: isName || (isTheirs && !isBeside(word)) })
  }
  return words
}

/** The words of each of `textsOf`. */
const namesIn = ({ byHand, picks, seen, answers }: Naming, push: KnownPush): Word[][] => [
  wordsOf(byHand, push, true),
  picks.flatMap((label) => wordsOf(label, push, isOrderOf(label, push))),
  seen.flatMap((text) => wordsOf(text, push, false)),
  wordsOf(answers ?? '', push, false),
]

/**
 * The branches, and the tags, that a word is exactly the name of, by their whole names: main, origin/main and
 * refs/heads/main are the same one, but where a branch is called origin/main.
 */
function refsOf(word: string, { refs, by }: KnownPush): string[] {
  // A sentence and the keyboard of a phone begin with a large letter, so a name in small ones may stand there with some.
  for (const text of [word, folded(word)]) {
    const found = [text, `${HEADS}${text}`, `${TAGS}${text}`].filter((ref) => refs.has(ref))
    if (found.length > 0) return found
    const behind = ['origin', by].flatMap((server) =>
      server !== undefined && text.startsWith(`${server}/`) ? [`${HEADS}${text.slice(server.length + 1)}`] : [],
    )
    const there = behind.filter((ref) => refs.has(ref))
    if (there.length > 0) return there
  }
  return []
}

/** Whether one of these words is exactly the name of what is written. */
const isNamed = (words: readonly Word[], written: WrittenRef, push: KnownPush): boolean =>
  words.some(({ text, isLeft, mayBe }) => mayBe && !isLeft && refsOf(text, push).includes(wholeOf(written)))

/** Whether words name any branch at all: one that is written, or one that is there and is called like no other word. */
const namesAny = (words: readonly Word[], push: KnownPush): boolean => {
  const writes = new Set((push.writes ?? []).map(wholeOf))
  return words.some(({ text, isName, mayBe }) => mayBe && refsOf(text, push).some((ref) => isName || writes.has(ref)))
}

/** Whether a word names another branch than the one that is written: one that is there, or one with nearly the same name. */
function isOther({ text: word, isName }: Word, written: WrittenRef, push: KnownPush): boolean {
  if (!isName || word.includes('//')) return false
  const found = refsOf(word, push)
  if (found.length > 0) return !found.includes(wholeOf(written))
  const [small, name] = [folded(word), folded(written.name)]
  if (name.endsWith(`/${small}`)) return false
  return push.ends.has(word) || push.ends.has(small) || isLike(small, name)
}

/** Of the longer of two names all of the other one has to be so much, or so much of it the same, that they are alike. */
const PART = 0.5
const ALIKE = 0.75
/** Whether one name may be read for the other, like ci/runner or ci/runners-2 for ci/runners. */
function isLike(one: string, other: string): boolean {
  if (!isSigned(other)) return false
  const [short, long] = one.length < other.length ? [one, other] : [other, one]
  const isEdge = (at: number) => !PLAIN.has(long[at] ?? '')
  const isPart = standsBetween(long, short, (at) => isEdge(at - 1), isEdge)
  if (isPart && short.length >= PART * long.length) return true
  let begin = 0
  while (begin < short.length && short[begin] === long[begin]) begin++
  let end = 0
  while (end < short.length - begin && short.at(-1 - end) === long.at(-1 - end)) end++
  return begin + end >= ALIKE * long.length
}

/** What says on a choice of a card that something is pushed. */
const PUSHES = setOf('push pushes တင် တင်ပါ တင်မယ် တင်ပါမယ် တင်လိုက် တင်လိုက်ပါ တင်လိုက်မယ် တင်ပေး တင်ပေးပါ')
/** What else stands on one that says no more than that, in English and in Burmese. */
const BESIDE = setOf(
  `yes ok okay please now do it this that go ahead to on onto into the a my your branch branches git github gitlab server
  origin directly straight recommended agent and also
  ဟုတ်ကဲ့ အိုကေ အခု အခုပဲ ပဲ ကို ကိုပါ ကိုပဲ က ထဲ ထဲကို ပေါ် ပေါ်ကို သို့ ရော တိုက်ရိုက် တန်း ပြီး
  ပါ မယ် ပါမယ် လိုက် လိုက်ပါ လိုက်မယ် ပေး ပေးပါ လုပ် လုပ်ပါ လုပ်မယ် လုပ်ပါမယ် လုပ်လိုက် လုပ်လိုက်ပါ လုပ်လိုက်မယ် လုပ်ပေး လုပ်ပေးပါ
  ခိုင်းမယ် ခိုင်းပါမယ် အကြံပြု`,
)
/** A word that stands beside every push names none, though a branch may be called so. */
const isBeside = (word: string): boolean => BESIDE.has(folded(word)) || PUSHES.has(folded(word))
const SIGNS = [...BLANKS, ...'.,:;!()[]“”"\'`၊။→–—']

/**
 * Whether a choice only says to push, onto which branch and from which: read whole, by a short list. With any other word
 * on it, like in "not to main" or "main after the review", nobody can tell what they agreed to there.
 */
function isOrderOf(label: string, push: KnownPush): boolean {
  const server = push.by ?? 'origin'
  const names = (push.writes ?? []).flatMap((written) => {
    const { name, from } = written
    return [name, wholeOf(written), `origin/${name}`, `${server}/${name}`, ...(from === undefined ? [] : [from])]
  })
  const known = [...PUSHES, ...BESIDE, ...SIGNS, ...names, server].map(folded)
  return madeOf(folded(label), new Set(known))?.some((word) => PUSHES.has(word)) === true
}

/** What the check has to know of a push, as Vecdo read it. `one`: their newest words, where they did not see the line. */
export function factsOfPush(push: KnownPush, one: Naming | null): string[] {
  const { to, by, isOfTask, writes, folders, others, more = [], places, crosses } = push
  if (to === null || writes === null)
    return [
      `Of this push: ${unsaidOf(push).join(' ')} The answer is "yes" only when the owner wrote exactly this command, or said yes to it where Vecdo had shown it.`,
    ]
  const texts = one === null ? [] : textsOf(one)
  const words = one === null ? [] : namesIn(one, push).flat()
  const isSaid = (ref: string) => words.some(({ text, mayBe }) => mayBe && refsOf(text, push).includes(ref))
  const unnamed = one === null ? [] : writes.filter((written) => !isNamed(words, written, push))
  const unsaid = one === null ? [] : writes.flatMap(({ from }) => from ?? []).filter((name) => !isSaid(HEADS + name))
  const unnamedOf = (some: readonly Place[]) =>
    one === null ? [] : some.filter((place) => !namesPlace(texts.join('\n'), place)).map(({ text }) => text)
  const [away, crossed] = [unnamedOf(places), unnamedOf(crosses)]
  const shared = writes.filter((written) => isOfOthers(written, push))
  const what = writes.map((written) => {
    const from = written.from === undefined ? '' : `, from “${inLine(written.from, 200)}”`
    return `the ${kindOf(written)} “${written.name}”${from}`
  })
  const where = isOfTask ? 'there' : 'now in the settings of a copy that its agent can change'
  const called = by === undefined ? '' : `, which is “${inLine(by, 100)}” ${where}`
  const of = folders.length === 0 ? '' : ` That is the repository of ${list(folders)}, a folder of this project.`
  return [
    `This push writes ${what.join(' and ')}, and nothing else. It goes to ${list(to)}${called}.${of}`,
    ...(folders.length > 0 && others.length > 0
      ? [
          `This project has other repositories too, like ${list(others.slice(0, MOST_TOLD))}. Where the owner meant one of these instead, the answer is not "yes".`,
        ]
      : []),
    ...(shared.length > 0
      ? [
          `Others work on ${list(shared.map(({ name }) => name))} too. Words that only want a pull request, or a merge into it, do not ask for a push onto it.`,
        ]
      : []),
    ...(unnamed.length > 0
      ? [
          `The owner's newest words, with what they answer, do not name ${list(unnamed.map(({ name }) => name))}, which it writes. The answer is "yes" only when it is plain that they meant exactly ${unnamed.length === 1 ? 'this one' : 'these'}.`,
        ]
      : []),
    ...(unsaid.length > 0
      ? [
          `Nor do they name ${list(unsaid)}, from which it takes that. Where they mean other work, the answer is not "yes".`,
        ]
      : []),
    ...(away.length > 0
      ? [
          `Vecdo does not know ${list(away)} as a repository of this project, and their words do not name it. The answer is "yes" only when it is plain that they meant exactly this one.`,
        ]
      : []),
    ...(crossed.length > 0
      ? [
          `It takes that from a copy of another repository than ${list(crossed)}, which their words do not name. The answer is "yes" only when it is plain that they meant exactly this one.`,
        ]
      : []),
    ...(more.length > 0 ? [`By the settings of git it may take more along (${more.join(', ')}).`] : []),
  ]
}
