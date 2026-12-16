// @vitest-environment jsdom
import type { DeciderRun, Decision } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, expect, test } from 'vitest'
import conversation from '../src/renderer/task/Conversation.module.css'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { blocksOfElement, copiedOfBlocks } from '../src/renderer/task/copying.ts'
import cards from '../src/renderer/task/DecisionCard.module.css'
import { DecisionCard } from '../src/renderer/task/DecisionCard.tsx'
import left from '../src/renderer/task/LeftCard.module.css'
import markdown from '../src/renderer/task/Markdown.module.css'
import shownFiles from '../src/renderer/task/ShownFiles.module.css'
import statusCard from '../src/renderer/task/StatusCard.module.css'
import type { Block } from '../src/renderer/task/transcript.ts'
import { loadCss } from './css.ts'

beforeAll(() => {
  loadCss('task/Markdown.module.css', markdown as unknown as Record<string, string>)
  loadCss('task/Conversation.module.css', conversation as unknown as Record<string, string>)
  loadCss('task/DecisionCard.module.css', cards as unknown as Record<string, string>)
  loadCss('task/LeftCard.module.css', left as unknown as Record<string, string>)
  loadCss('task/StatusCard.module.css', statusCard as unknown as Record<string, string>)
  loadCss('task/ShownFiles.module.css', shownFiles as unknown as Record<string, string>)
})

afterEach(() => {
  document.body.innerHTML = ''
})

const DECISION: Decision = {
  id: '00000000-0000-4000-8000-000000000010',
  chatId: '00000000-0000-4000-8000-000000000011',
  turnId: '00000000-0000-4000-8000-000000000012',
  accountId: 'a',
  category: 'question',
  title: 'Which colour should the button be?',
  detail: 'The design shows both.',
  about: null,
  options: [
    { label: 'Blue', description: 'like the links' },
    { label: 'Ember', description: null },
  ],
  multiple: false,
  status: 'waiting',
  answer: null,
  createdAt: 0,
  answeredAt: null,
  byVecdo: false,
  byDecider: false,
  deciding: false,
  trash: null,
  also: [],
}

const run = (fields: Partial<DeciderRun> = {}): DeciderRun => ({
  id: '00000000-0000-4000-8000-000000000020',
  chatId: DECISION.chatId,
  turnId: DECISION.turnId,
  kind: 'question',
  decisionId: DECISION.id,
  mode: 'on',
  status: 'advised',
  topic: 'taste',
  answer: 'Blue',
  confidence: 90,
  reason: 'Matches existing controls.',
  leftToUser: 'you asked to pick colours yourself.',
  trace: null,
  items: null,
  council: null,
  merge: null,
  rating: null,
  wanted: null,
  why: null,
  ratedAt: null,
  userAnswer: null,
  agreed: null,
  accountId: 'a',
  model: 'm',
  createdAt: 1_000,
  decidedAt: 2_000,
  ...fields,
})

function renderCard(decider: DeciderRun) {
  document.body.innerHTML = renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: DECISION,
      decider,
      account: 'Claude A',
      task: 'Buttons',
      position: 1,
      count: 1,
      onMove: () => {},
      onAnswer: async () => true,
    }),
  )
  return document.body
}

test('DecisionCard renders DeciderAdvice states, highlights recommended choice, and keeps copied options clean', () => {
  const thinking = renderCard(
    run({ status: 'thinking', answer: null, confidence: null, reason: null, leftToUser: null }),
  )
  expect(thinking.textContent).toContain('The Decider thinks about it')

  const advised = renderCard(run())
  expect(advised.textContent).toContain('The Decider would answer: Blue')
  expect(advised.textContent).toContain('Sure')
  expect(advised.textContent).toContain('Why it is yours: You asked to pick colours yourself.')
  expect(advised.textContent).toContain('Matches existing controls.')
  const buttons = [...advised.querySelectorAll('button')]
  const blue = buttons.find((b) => b.textContent?.includes('Blue'))
  const ember = buttons.find((b) => b.textContent?.includes('Ember'))
  expect(blue?.getAttribute('data-leaning')).toBe('true')
  expect(blue?.textContent).toContain('◆ Decider')
  expect(ember?.getAttribute('data-leaning')).toBeNull()

  // Copying skips the inline Decider badge on choice buttons
  const copied = copiedOfBlocks(blocksOfElement(advised.firstElementChild as Element)).plain
  expect(copied).toContain('- Blue\n- Ember')
  expect(copied).not.toContain('- Blue · ◆ Decider')

  // Renders cleanly even when answer === null as long as leftToUser / reason are present
  const noLeaning = renderCard(
    run({ answer: null, confidence: null, reason: 'Needs product call.', leftToUser: 'only you decide' }),
  )
  expect(noLeaning.textContent).toContain('Left to you by the Decider')
  expect(noLeaning.textContent).toContain('Why it is yours: Only you decide')
})

test('Conversation suppresses duplicate LeftCard for decisionId notices while keeping turn-end LeftCard and needsYou notices', async () => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const blocks: Block[] = [
    {
      type: 'left',
      key: 'l-question',
      id: 'c-question',
      turnId: 't1',
      left: {
        items: [
          {
            what: 'Waiting question card',
            why: 'yours.',
            leaning: 'Blue',
            reason: '',
            sure: 90,
            options: [],
            point: null,
          },
        ],
        next: 'Waiting',
        decisionId: DECISION.id,
      },
      text: '',
      open: true,
      answered: null,
      source: 'decider',
    },
    {
      type: 'left',
      key: 'l-turnend',
      id: 'c-turnend',
      turnId: 't1',
      left: {
        items: [
          {
            what: 'Merge PR #12 into main?',
            why: 'merging is yours.',
            leaning: 'yes',
            reason: '',
            sure: 85,
            options: [],
            point: null,
          },
        ],
        next: 'Optional',
        decisionId: null,
      },
      text: '',
      open: true,
      answered: null,
      source: 'decider',
    },
    {
      type: 'left',
      key: 'l-notice',
      id: 'c-notice',
      turnId: 't1',
      left: null,
      text: 'The memory of this project needs shortening.',
      open: true,
      answered: null,
      source: 'decider',
    },
  ]

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => {
      root.render(
        createElement(Conversation, {
          blocks,
          nameOf: () => ({ name: 'Claude A', account: null }),
          turn: null,
          folder: null,
          onContinue: null,
          skills: [],
          onOpenSkill: () => {},
        }),
      )
    })
    const text = container.textContent ?? ''
    expect(text).not.toContain('Waiting question card')
    expect(text).toContain('Merge PR #12 into main?')
    expect(text).toContain('The memory of this project needs shortening.')
  } finally {
    act(() => root.unmount())
  }
})
