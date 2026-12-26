import type { CardWords } from '@vecdo/protocol'
import type { z } from 'zod'
import type { Automations } from '../automations.ts'
import type { CleanUp } from '../clean-up.ts'
import type { GitHub } from '../github.ts'
import type { Does } from '../in-their-place-table.ts'
import type { Runner } from '../runner.ts'
import type { StorageOfData } from '../storage.ts'
import type { Store } from '../store.ts'
import type { Workspaces } from '../workspaces.ts'

// What a kind of card is that Vecdo Bot prepares and the user presses (`cards.ts` has all that they share). Each kind is
// one file in this folder with its tests, and one line in `kinds.ts`. It says what the bot may ask for, looks at whether
// that can be done, writes the words of the card, and does it. Who may show and press a card, that it counts once, that it
// says so when something changed, and that it survives a restart, is not its matter.

/**
 * What a card is about is not so, or not any more, or cannot be done. The bot reads it while the card is prepared, and the
 * user on the card once they pressed it: so write it for both, without "you", like `The folder “shop” is gone.`
 */
export class CardRefused extends Error {}

/** The parts of the engine that know and change what cards are about. */
export interface CardParts {
  store: Store
  workspaces: Workspaces
  runner: Runner
  automations: Automations
  storage: StorageOfData
  github: GitHub
  /** The folder with the data of Vecdo itself. */
  dataDir: string
  cleanUp: CleanUp
}

/** What a kind is told beside its change: the same when the card is prepared and when it is pressed. */
export interface CardAt<Choice = unknown> {
  parts: CardParts
  now: number
  /**
   * What the user wrote themselves in the turn in which the bot prepares the card, and the paths of the folders that they
   * put into it. The bot may name only what stands here where it would otherwise find out something by trying, like which
   * folders there are.
   */
  owner: { turnId: string; words: string; folders: string[] }
  /**
   * The task from which the bot had words of the outside before it when it prepared the card, like of a page or an issue.
   * The card says so by itself: a kind reads it only to be more careful. `earlier`: not in that turn, nor in an answer of
   * the bot that the user may mean, but in another one of the last, which stand before it in every turn (`instructs`).
   */
  outside: { chatId: string; name: string; earlier?: true } | null
  /** What the user chose on the card when they pressed it, as `choice` of the kind read it. `null` before that. */
  choice: Choice | null
}

export interface CardDoing<Choice = unknown, Result = unknown> extends CardAt<Choice> {
  /**
   * Keeps how far it is, which the card shows at once and which is still there after a restart: for a kind that does one
   * thing after the other. Say of each that it begins before it begins, so that nothing is done that nobody knows of.
   */
  wrote(result: Result): void
  /** Aborted when the engine ends: begin nothing new then. `settle` says the rest. */
  signal: AbortSignal
  /** Aborted when the user pressed Stop, only for a kind with `stops`: begin nothing new, and say how far it came. */
  stopped: AbortSignal
}

/** How it went. */
export interface CardDone<Result = unknown> {
  /** What was done, in words for the user, like `New tasks begin with Opus on “Saya”.` */
  said: string
  /** What the card of this kind in the app shows of it. Without it, what `wrote` kept last stays. */
  result?: Result
  /**
   * What the bot is told, which wakes it. Only when it goes on with something then, like a first task in a new project:
   * each wake-up uses some of a plan.
   */
  tells?: string
}

/**
 * All that a kind has to say. `Change`: what its card stands for, as plain JSON that this kind alone reads. It holds all
 * that `apply` needs, with ids instead of names, and what proves later that something is still the same, like the number of
 * a file on the disk. It is kept with the card, never sent to a client or to the bot, and nothing can change it.
 */
export interface CardKind<
  Values extends z.ZodObject = z.ZodObject,
  Change extends object = object,
  Choice = unknown,
  Result = unknown,
> {
  /** Its name for the bot and for the app, like `default-model`. */
  name: string
  /** When the bot uses it, in a sentence for the bot. */
  about: string
  /** What the bot says, each with `describe`. What is not in here is refused, and so is a value that does not fit. */
  values: Values
  /**
   * That its card brings words of the bot to agents, like the instruction of an automation. The card then also says when
   * the bot had text from outside before it in one of its last turns, whose words stand before it in every turn: "yes, do
   * that" is about what it said there, and so is "at 10 rather than 9" after it.
   */
  instructs?: true
  /**
   * What the user can choose on the card, which only an app that draws the middle of this kind sends. Without it a press
   * with a choice is refused, and with it a press without one, unless the schema says what that means.
   */
  choice?: z.ZodType<Choice>
  /**
   * It does one thing after the other, and the user can stop it between two of them (`stopped` of `apply`). The middle of
   * the app says so too (`middles.ts`), which shows Stop then.
   */
  stops?: true
  /**
   * Finds what the bot means, once, when the card is prepared: ids for names, and a login where it named none. Nothing is
   * found or chosen anew at the press. What is only a part and cannot be done is left out here, the rest stands.
   */
  resolve(values: z.output<Values>, at: CardAt<Choice>): Change | Promise<Change>
  /**
   * What the card is about within its kind, like the id of an automation. Cards of one kind about different things stand
   * side by side, and a newer one about the same takes the place of the older one. Without it all of a kind are about the
   * same.
   */
  of?(change: Change): string
  /**
   * Throws a `CardRefused` when it cannot be done, or when something is otherwise than when the card was prepared that the
   * card does not say. Asked when it is prepared, and first of all at the press. What can still change while the rest is
   * looked at, like a folder, `apply` looks at once more itself, right before it touches it.
   */
  check(change: Change, at: CardAt<Choice>): void | Promise<void>
  /**
   * All that the card says, from what is so now and from the change. Asked again at the press, always without a choice:
   * whatever it says otherwise then, but for the lines that `moves` and `view`, ends the card and nothing is done.
   */
  describe(change: Change, at: CardAt<Choice>): CardWords | Promise<CardWords>
  /**
   * The request that does the same as this card, with all that it changes, and what the card has chosen at first. With full
   * permission nobody presses a card: the one place that decides what the bot may do in the user's place
   * (in-their-place.ts) looks at that request, and then `apply` does it at once, with everything that this kind looks at.
   */
  asks(change: Change, words: CardWords): { does: Does; params: object; choice?: Choice }
  /**
   * Does exactly the change, only after a press that proved to be the user's, or because they asked for it (`asks`). It may take long: the user sees that it
   * works. When it throws, the card says that it did not work, and why. The settings of the card are not its matter.
   */
  apply(change: Change, at: CardDoing<Choice, Result>): CardDone<Result> | Promise<CardDone<Result>>
  /**
   * `apply` was cut off, like when the engine ended while it worked or could not write down how it went. Looks how far it
   * came, and changes nothing. `result`: what it wrote down last. Without it the card says that nobody knows. It is never
   * done again by itself.
   */
  settle?(
    change: Change,
    at: CardAt<Choice> & { result: Result | null },
  ): (CardDone<Result> & { state: 'done' | 'failed' }) | Promise<CardDone<Result> & { state: 'done' | 'failed' }>
}

/** A kind as the list holds it, whatever its own types are. */
export type AnyCardKind = CardKind

/** A kind of card, whose types follow from its schemas and from what `resolve` gives. */
export const cardKind = <Values extends z.ZodObject, Change extends object, Choice = unknown, Result = unknown>(
  kind: CardKind<Values, Change, Choice, Result>,
): AnyCardKind => kind as unknown as AnyCardKind
