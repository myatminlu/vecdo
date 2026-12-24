import type { FollowUp } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { changesOf, DEFAULT_PREFS, type Seen } from '../src/renderer/notify/plan.ts'
import { dueWords, fieldOf, followUpState, timeOfField } from '../src/renderer/task/follow-ups.ts'
import { transcript } from '../src/renderer/task/transcript.ts'

const at = new Date(2026, 11, 23, 9).getTime()
const now = new Date(2026, 11, 17, 14).getTime()
const followUp = (fields: Partial<FollowUp> = {}): FollowUp => ({
  ...{ id: 'f', chatId: 'c', title: 'Check the logs', prompt: 'Read them', dueAt: at, onlyReads: true },
  ...{ status: 'waiting', reason: null, turnId: 't', createdAt: now },
  ...fields,
})

test('a follow-up says when it is due, why it waits longer, and whether it can still be changed', () => {
  expect(dueWords(at, now)).toBe('Wed, Dec 23 at 9:00 am')
  expect(dueWords(new Date(2027, 10, 1, 9).getTime(), now)).toContain('2027')
  expect(followUpState(followUp({ reason: 'It starts when its chat is done.' }))).toMatchObject({
    words: 'It starts when its chat is done.',
    open: true,
  })
  expect(followUpState(followUp({ status: 'failed', reason: 'No folder' }))).toMatchObject({ tone: 'bad', open: true })
  expect(followUpState(followUp({ status: 'started' })).open).toBe(false)
  expect(followUpState(followUp({ status: 'cancelled' })).open).toBe(false)
  expect(timeOfField(fieldOf(at))).toBe(at)
  expect(timeOfField('')).toBeNull()
})

test('its card is where it was planned, and its message says that Vecdo sent it', () => {
  const started = { type: 'turn.started' as const, accountId: 'a', model: 'm', text: 'Read them' }
  const list = [
    { type: 'followup' as const, id: 'f', title: 'Check the logs', dueAt: at, onlyReads: true },
    { ...started, followUp: { id: 'f', title: 'Check the logs' } },
  ].map((event, index) => ({ seq: index + 1, chatId: 'c', turnId: 't', at: now, event }))
  const blocks = transcript(list)
  expect(blocks.find(({ type }) => type === 'followup')).toMatchObject({ id: 'f', dueAt: at })
  expect(blocks.find(({ type }) => type === 'user')).toMatchObject({ followUp: 'Check the logs' })
})

test('a follow-up that could not start is told, once', () => {
  const seen = (status: FollowUp['status']): Seen => ({
    ...{ waiting: [], chats: [], accounts: [], automations: [] },
    followUps: [followUp({ status, reason: 'Its folder is gone' })],
  })
  expect(changesOf(seen('waiting'), seen('failed'), DEFAULT_PREFS).show).toMatchObject([
    { id: 'followup:c:f', title: 'Check the logs could not start', body: 'Its folder is gone' },
  ])
  expect(changesOf(seen('failed'), seen('failed'), DEFAULT_PREFS).show).toEqual([])
})
