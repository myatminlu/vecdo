import { Container, Markdown, Spacer, Text } from '@earendil-works/pi-tui'
import {
  type ChatEvent,
  checksWaitFor,
  EFFORT_NAMES,
  type Effort,
  findStatus,
  forUser,
  lackWords,
  letDoLine,
  pausedBy,
  pausedDetail,
  problemsIn,
  retriesOf,
  retryLine,
  shownSoFar,
  type TurnEvent,
  TurnReviews,
  WorkClock,
  waitingFor,
  waitsWords,
  wentOnText,
  wokeLine,
  wokeTasks,
  workedUntil,
} from '@vecdo/protocol'
import { DoneCount, notRunWords } from '../done.ts'
import {
  answeredWords,
  describeAbout,
  dollars,
  FROM_PHONE,
  forUserWords,
  goalLine,
  keptWords,
  lacksDocker,
  lastLines,
  learnedWords,
  movedWords,
  replyLine,
  secretWords,
  thoughtLine,
  unreadWords,
  VERBS,
  whenWords,
} from '../print.ts'
import { deliveredText, STATUS_COLOURS, statusText } from '../status.ts'
import { cardText, Lines, spokenText } from './parts.ts'
import { amber, blue, bold, colored, green, markdownTheme, quiet, red } from './theme.ts'

/**
 * What was said and done. New things are only added at the end, because what has left the screen belongs to the
 * terminal and cannot be changed there without drawing everything again.
 */
export class Transcript extends Container {
  readonly #accountName: (id: string) => string
  /** Whether an account is an API key. */
  readonly #isKey: (id: string) => boolean
  /** Who works on the turn of now. */
  #accountId = ''
  /** What the agent says now, and the checklist of its status once that is whole. */
  #text: { component: Markdown; text: string; status: Text | null } | null = null
  #last: 'tool' | 'other' = 'other'
  readonly #tools = new Map<string, string>()
  /** The skills that the answer of now has used, which show once each. */
  readonly #skills = new Set<string>()
  readonly #questions = new Map<string, string>()
  /** What was shown of each merge of the Decider, by its run, so that a state shows once. */
  readonly #merges = new Map<string, Set<string>>()
  #lastTool = ''
  #who = ''
  /** How long the turn has really worked, without the time it waited for the user. */
  readonly #work = new WorkClock()
  #cost = 0
  /** The reviews of the turn, and whether the one of now looks at only the fixes of what the one before found. */
  readonly #reviews = new TurnReviews()
  #fixes = false
  /** What went without asking in the turn of now, for one line at its end: every command is in the log. */
  readonly #done = new DoneCount()

  constructor(accountName: (id: string) => string, isKey: (id: string) => boolean = () => false) {
    super()
    this.#accountName = accountName
    this.#isKey = isKey
  }

  /** Starts again with nothing, after the screen was cleared. */
  reset(): void {
    this.clear()
    this.#text = null
    this.#last = 'other'
    this.#who = ''
  }

  /** A patch with the usual colours. */
  patch(text: string): void {
    const colour = (row: string) => {
      if (/^(diff --git|\+\+\+|---) /.test(row)) return bold(row)
      if (row.startsWith('@@')) return blue(row)
      if (row.startsWith('+')) return green(row)
      if (row.startsWith('-')) return red(row)
      return row
    }
    const rows = text.split('\n').map(colour)
    this.#add(new Lines(() => rows.map((row) => `  ${row}`)))
  }

  /** Something the screen itself has to say. */
  say(text: string, paint: (text: string) => string = quiet): void {
    this.#add(new Text(paint(text), 2, 0))
  }

  markdown(text: string): void {
    this.#add(new Markdown(text, 2, 0, markdownTheme))
  }

  /** How long the last turn has really worked until `now`. */
  workedUntil(now: number): number {
    const worked = this.#work.worked
    return worked ? workedUntil(worked, now) : 0
  }

  show({ event, turnId = '', at }: Pick<ChatEvent, 'event' | 'at'> & Partial<Pick<ChatEvent, 'turnId'>>): void {
    this.#work.add({ at, turnId, event })
    this.#reviews.add(event)
    if (event.type !== 'text.delta' && this.#text) {
      this.#showText(true)
      this.#text = null
    }
    switch (event.type) {
      case 'turn.started': {
        this.#cost = 0
        this.#accountId = event.accountId
        this.#skills.clear()
        this.#done.clear()
        if (event.movedFrom)
          this.say(
            `${this.#accountName(event.movedFrom)} is paused. ${this.#accountName(event.accountId)} goes on.`,
            amber,
          )
        // Above the message, like in the composer of the app.
        if (event.about) this.#add(new Text(quiet(describeAbout(event.about)), 3, 0))
        if (event.quote) this.#add(new Text(quiet(replyLine(event.quote)), 3, 0))
        if (event.byDecider) this.#add(new Text(quiet('The Decider, in your place:'), 3, 0))
        // Vecdo woke the chat about its tasks: its own quiet lines, never a message of the user.
        if (event.woke) {
          this.#add(new Text(quiet(`${wokeLine(event.woke)}\n${wokeTasks(event.woke)}`), 3, 0))
        } else if (event.letDo) {
          this.#add(new Text(quiet(letDoLine(event.letDo)), 3, 0))
        } else if (event.wentOn) {
          this.#add(new Text(quiet(wentOnText(event.wentOn)), 3, 0))
        } else {
          if (event.byVecdo) this.#add(new Text(quiet('Vecdo, while you were away:'), 3, 0))
          if (event.fromPhone) this.#add(new Text(quiet(FROM_PHONE), 3, 0))
          this.#add(spokenText(event.text))
        }
        this.#changeWho(event.accountId, event.model, event.effort)
        break
      }
      case 'thinking':
        this.#add(new Text(quiet(thoughtLine(event.text)), 3, 0))
        break
      case 'answer.begins':
        if (!event.alone) this.#add(new Text(quiet(event.to.map(replyLine).join('\n')), 3, 0))
        break
      case 'text.delta':
        if (this.#text) {
          this.#text.text += event.text
          this.#showText(false)
        } else if (event.text.trim()) {
          this.#text = { component: new Markdown('', 2, 0, markdownTheme), text: event.text, status: null }
          this.#add(this.#text.component)
          this.#showText(false)
        }
        break
      case 'tool.started': {
        const title = `${VERBS[event.kind]} ${event.title.split('\n')[0]}`
        this.#tools.set(event.id, title)
        this.#lastTool = event.id
        this.#tool(`  ${blue('●')} ${quiet(title)}`)
        break
      }
      case 'skill.used':
        // A line of its own, quiet like the tools, once for each skill in an answer. A failure says its name.
        this.#tools.set(event.id, `Skill activated: ${event.name}`)
        if (this.#skills.has(event.name)) break
        this.#skills.add(event.name)
        this.#lastTool = event.id
        this.#tool(quiet(`  ✦ Skill activated: ${event.name}`))
        break
      case 'tool.finished':
        // Right below it when nothing came in between, otherwise with the name.
        if (!event.ok) {
          const name = event.id === this.#lastTool ? '' : ` ${this.#tools.get(event.id) ?? ''}`
          this.#tool(
            event.instead ? quiet(`  └ ${notRunWords(event.instead)}${name}`) : `  ${red('└ failed')}${quiet(name)}`,
          )
        }
        break
      case 'message.added':
        // What the user let it do from their list: the words beside it are for its agent.
        if (event.letDo) {
          this.#add(new Text(quiet(letDoLine(event.letDo)), 3, 0))
          break
        }
        // Written while the agent works. It takes it in at its next step, which only says so when it ends without.
        if (event.about) this.#add(new Text(quiet(describeAbout(event.about)), 3, 0))
        if (event.quote) this.#add(new Text(quiet(replyLine(event.quote)), 3, 0))
        if (event.fromPhone) this.#add(new Text(quiet(FROM_PHONE), 3, 0))
        this.#add(spokenText(event.text))
        this.#add(new Text(quiet('It takes this in at its next step.'), 3, 0))
        break
      case 'account.switched':
        this.#accountId = event.to
        if (event.by) {
          const how = event.by === 'bot' ? ', as you wrote to Vecdo Bot' : ''
          this.say(`You switched to ${this.#accountName(event.to)}, ${event.model}${how}.`, quiet)
        } else
          this.say(`${this.#accountName(event.from)} reached its limit. ${this.#accountName(event.to)} goes on.`, amber)
        break
      case 'cost':
        this.#cost += event.usd
        break
      case 'decision.asked':
        this.#questions.set(event.decisionId, event.title)
        break
      case 'decision.answered':
        this.#add(
          new Text(
            `${amber('?')} ${this.#questions.get(event.decisionId) ?? ''}\n  ${event.instead ? quiet(answeredWords(event)) : `${bold(event.answer)}${event.byBot ? quiet(' · by Vecdo Bot') : ''}`}`,
            2,
            0,
          ),
        )
        break
      case 'preference':
        this.say(`Remembered for all agents: ${event.text}`, quiet)
        break
      case 'backup':
        this.say(keptWords(event), quiet)
        break
      case 'learned':
        this.say(learnedWords(event), quiet)
        break
      case 'task.moved':
        this.say(movedWords(event), quiet)
        break
      case 'unread.ran':
        this.say(unreadWords(event), quiet)
        break
      case 'passed':
        this.#done.add(event)
        break
      case 'lead.asked':
      case 'lend.asked':
      case 'app.asked':
      case 'tasks.renamed':
      case 'handed':
        this.say(event.text, quiet)
        break
      case 'card.asked':
        this.#add(cardText(event.text))
        break
      case 'tasks.switched':
        this.say([event.text, event.warning].filter(Boolean).join('\n'), quiet)
        break
      case 'goal':
        this.say(goalLine(event), quiet)
        break
      case 'followup':
        this.say(`Looks again ${whenWords(event.dueAt)}: ${event.title}`, quiet)
        break
      case 'notice':
        // What only the user can decide or do is shown whole, in the colour of what waits for them.
        if (forUser(event)) this.#add(new Text(forUserWords(event, amber), 2, 0))
        else this.say(event.text, lacksDocker(event) ? amber : quiet)
        break
      case 'retry':
        this.say(retryLine(event, at), amber)
        break
      case 'delivered':
        // Under the status of the answer: what the agent handed over, with whole paths and addresses to click.
        this.#add(new Text(deliveredText(event.title, event.items, bold, quiet), 2, 0))
        break
      case 'jobs':
        if (event.waiting && event.jobs.length > 0) this.say(waitingFor(event.jobs))
        break
      case 'secret.saved':
        // Its name and note: the value never is in the chat.
        this.#add(new Text(secretWords(event).line, 2, 0))
        break
      case 'turn.waits':
        this.say(waitsWords(event, this.#accountName(event.accountId)), amber)
        break
      case 'review.started': {
        this.#lastTool = 'review'
        this.#fixes = event.fixes === true
        const who = this.#accountName(event.accountId)
        const what = this.#fixes
          ? `${who} checks the fixes, ${event.model}, in a clean session`
          : `Review by ${who}, ${event.model}, in a clean session`
        this.#tool(`  ${blue('◆')} ${quiet(what)}`)
        break
      }
      case 'review.finished': {
        const name = this.#lastTool === 'review' ? '' : ' review'
        // What the review of the fixes was not shown, which nobody looked at again.
        const unseen = event.unseen ? amber(`, ${problemsIn(event.unseen)} not shown`) : ''
        if (event.ok) this.#tool(`  ${green(this.#fixes ? '└ fixed' : '└ no problems')}${unseen}${quiet(name)}`)
        else {
          this.#tool(`  ${amber(this.#fixes ? '└ problems left' : '└ problems')}${unseen}${quiet(name)}`)
          this.#tool(quiet(lastLines(event.findings, 20)))
        }
        break
      }
      case 'check.waiting':
        this.#tool(`  ${quiet(`The checks wait: ${checksWaitFor(event)}`)}`)
        break
      case 'check.started':
        this.#lastTool = `check ${event.name}`
        this.#tool(`  ${blue('◆')} ${quiet(`Check ${event.name}: ${event.command}`)}`)
        break
      case 'check.finished': {
        // Right below it when nothing came in between, otherwise with the name.
        const name = this.#lastTool === `check ${event.name}` ? '' : ` ${event.name}`
        // One that is only said to have lacked a service did not run again for that.
        const how = quiet(`${name}${event.needs && event.seconds === 0 ? '' : ` · ${event.seconds} s`}`)
        if (event.ok) this.#tool(`  ${green('└ passed')}${how}`)
        else {
          // One that lacked a service of the project says nothing of the code.
          this.#tool(`  ${event.needs ? amber('└ not tested') : red('└ failed')}${how}`)
          if (event.needs) this.addChild(new Text(quiet(lackWords(event.needs)), 4, 0))
          if (event.output) this.#tool(quiet(lastLines(event.output, 12)))
        }
        break
      }
      case 'merge':
        this.#merge(event)
        break
      case 'turn.undone':
        this.say('Undone. The files are as they were before the last message.')
        break
      case 'turn.finished':
      case 'turn.failed':
      case 'turn.stopped':
      case 'turn.paused':
        this.#end(event)
    }
  }

  /**
   * A merge that the Decider decided, or that its task asked for while the user is not asked, as the engine verifies it: a
   * line when it starts, one for each step that is done, and one at the end. Never again what was shown.
   */
  #merge({ runId, merge }: Extract<TurnEvent, { type: 'merge' }>): void {
    const shown = this.#merges.get(runId) ?? new Set<string>()
    this.#merges.set(runId, shown)
    const once = (key: string, line: string) => {
      if (shown.has(key)) return
      shown.add(key)
      this.#tool(line)
    }
    const { number, title, base, sha, unasked, commit } = merge
    const who = unasked ? 'Vecdo' : 'The Decider'
    once('start', `  ${blue('◆')} ${quiet(`${who} merges #${number} ${title} into ${base} when everything is green`)}`)
    for (const { kind, state, text } of merge.steps) {
      if (state === 'waiting' || state === 'running') continue
      const mark = state === 'ok' ? green('✓') : state === 'not-run' ? amber('!') : red('✗')
      once(`${kind} ${state} ${text}`, `  ${mark} ${quiet(`${MERGE_STEPS[kind]}: ${text}`)}`)
    }
    if (merge.state === 'merged') {
      const said = `#${number} into ${base}, exactly ${sha.slice(0, 7)}`
      once('end', `  ${green(unasked ? '◆ Merged by Vecdo' : '◆ Merged by the Decider')} ${quiet(said)}`)
      // Comes a moment later, when GitHub says which one it is.
      if (commit)
        once('commit', `  ${quiet(`It is commit ${commit.slice(0, 10)}. Press Revert on GitHub to take it back.`)}`)
    }
    if (merge.state === 'fixing')
      once('end', `  ${amber('◆ Not merged yet:')} ${quiet(`${merge.why ?? ''} The agent fixes it first.`)}`)
    if (merge.state === 'left')
      once(
        'end',
        `  ${amber(unasked ? '◆ Not merged:' : '◆ The Decider leaves the merge to you:')} ${quiet(merge.why ?? '')}`,
      )
  }

  /** Where a new or another task begins. */
  rule(text: string): void {
    this.#who = ''
    this.#add(new Lines((width) => [quiet(`── ${text} ${'─'.repeat(Math.max(0, width - text.length - 4))}`)]))
  }

  #changeWho(accountId: string, model: string, effort?: Effort | null): void {
    const who = [this.#accountName(accountId), model, effort && EFFORT_NAMES[effort].toLowerCase()]
      .filter(Boolean)
      .join(', ')
    if (who !== this.#who) this.addChild(new Text(quiet(who), 3, 0))
    this.#who = who
  }

  #end(event: Extract<TurnEvent, { type: 'turn.finished' | 'turn.failed' | 'turn.stopped' | 'turn.paused' }>): void {
    const done = this.#done.line()
    if (done) this.say(done)
    this.#done.clear()
    const took = duration(this.#work.worked?.ms ?? 0) + (this.#cost ? ` · ${dollars(this.#cost)}` : '')
    if (event.type === 'turn.paused') {
      this.say(`${pausedBy(event)} after ${took}. ${pausedDetail(event)} To go on: /unpause`.replace('  ', ' '), amber)
      return
    }
    // What became of the problems that a review found, as the owner decided (A): fixed, or left to the user. Or that
    // nobody has reviewed the change, because its review gave no answer.
    const outcome = this.#reviews.outcome
    if (event.type === 'turn.finished' && outcome?.review === 'fixed') {
      this.say(`Done in ${took} · ${green('review problems fixed')}`)
    } else if (event.type === 'turn.finished' && outcome?.review === 'open' && outcome.left.trim()) {
      this.say(`Done in ${took} · ${amber(`${problemsIn(outcome.left)} left`)}`)
      this.#tool(quiet(lastLines(outcome.left, 20)))
    } else if (event.type === 'turn.finished' && outcome?.review === 'open') {
      this.say(`Done in ${took} · ${amber('problems left')}`)
    } else if (event.type === 'turn.finished' && outcome?.review === 'found') {
      this.say(`Done in ${took} · ${amber('the review found problems')}`)
    } else if (event.type === 'turn.finished' && outcome?.review === 'skipped') {
      this.say(`Done in ${took} · ${amber('not reviewed')}`)
    } else if (event.type === 'turn.finished') this.say(`Done in ${took}`)
    else if (event.type === 'turn.failed') {
      this.say(`Failed: ${event.message}`, red)
      // Whether and when it goes on by itself is said under it, once Vecdo has found that out.
      if (event.reason === 'limit')
        this.say(
          this.#isKey(this.#accountId)
            ? 'Give the API key a larger budget with /budget, or choose another account or agent with /account, then /continue'
            : 'To go on now, choose another account or agent with /account, then /continue',
        )
      else if (retriesOf(event.reason) > 0) this.say('To go on when it works again: /continue')
    } else if (event.by === 'user') this.say(`Stopped after ${took}`, amber)
    else this.say('Cut off, because the engine was stopped. To go on: /continue', amber)
  }

  #tool(text: string): void {
    if (this.#last !== 'tool') this.addChild(new Spacer(1))
    this.addChild(new Lines(() => [text]))
    this.#last = 'tool'
  }

  /**
   * What the agent says, as Markdown, with its status as a checklist in colour under it once the block is whole. Until
   * then the block is held back; when it ends and cannot be read, it is shown as it was written.
   */
  #showText(ended: boolean): void {
    const said = this.#text
    if (!said) return
    const found = findStatus(said.text)
    if (found?.end != null && found.status) {
      said.component.setText(`${said.text.slice(0, found.start)}${said.text.slice(found.end)}`.trimEnd())
      const rows = statusText(found.status, (kind, words) => STATUS_PAINT[kind](words))
      // A status that only hands over has no points: its list comes by itself, and nothing empty stands for it.
      if (!rows) return
      if (said.status) said.status.setText(rows)
      else {
        said.status = new Text(rows, 2, 0)
        this.#add(said.status)
      }
      return
    }
    said.component.setText(ended ? said.text : said.text.slice(0, shownSoFar(said.text)))
  }

  #add(component: Text | Markdown | Lines): void {
    this.addChild(new Spacer(1))
    this.addChild(component)
    this.#last = 'other'
  }
}

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1_000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** The colours of the kinds of a status, the same as in the app. */
const STATUS_PAINT = Object.fromEntries(
  Object.entries(STATUS_COLOURS).map(([kind, colour]) => [kind, colored(colour)]),
) as Record<keyof typeof STATUS_COLOURS, (text: string) => string>

/** The steps of a merge of the Decider, in the words of the screen. */
const MERGE_STEPS: Record<Extract<TurnEvent, { type: 'merge' }>['merge']['steps'][number]['kind'], string> = {
  checks: "Vecdo's checks",
  review: 'Review',
  github: 'GitHub',
  local: 'CI here',
  conflicts: 'Conflicts',
  merge: 'Merge',
}
