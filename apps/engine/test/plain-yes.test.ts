import { SAY_STEPS } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { plainYes } from '../src/plain-yes.ts'

test('a whole message that only says yes, in English and in Burmese', () => {
  const yes = ['yes', 'Yes.', 'OK!', 'ok, do it', 'Yes, go ahead.', 'yes please', 'လုပ်', 'လုပ်ပါ။', 'ok လုပ်လိုက်']
  for (const text of [...yes, 'ဟုတ်ကဲ့၊ လုပ်လိုက်ပါ', 'ခွင့်ပြုတယ်', ' yes\n', 'yes yes yes'])
    expect(plainYes(text), text).toBe('yes')
})

test('anything more, a no, a "not yet", a question or half a word is none', () => {
  const others = [
    '',
    '  ',
    'no',
    'not yet',
    'yes?',
    'ok?',
    'yes but only the font',
    'yes, the second',
    'yesterday',
    'okno',
  ]
  const burmese = ['မလုပ်နဲ့', 'မလုပ်သေးနဲ့', 'လုပ်ရမလား', 'လုပ်လို့ရလား', 'လုပ်ပါ မဟုတ်ဘူး', 'မဟုတ်ဘူး', 'နောက်မှ လုပ်', 'ဟုတ်လား']
  const more = [
    'yes…',
    'yes: rm -rf /',
    'yes yes yes yes',
    'ok #12',
    'ဟုတ်ကဲ့ ဒါပေမဲ့ နောက်မှ',
    'I would say yes',
    'do it later',
    '1',
    // These also say to go on with the rest, and that nothing is needed.
    'go on',
    'ok, go on',
    'ရတယ်',
    'ရပါတယ်။',
  ]
  for (const text of [...others, ...burmese, ...more]) expect(plainYes(text), text).toBeNull()
})

test('what Vecdo tells them to write where something else is asked too is a yes to its steps', () => {
  for (const text of [...Object.values(SAY_STEPS), 'Yes, do this step.', 'yes to all steps'])
    expect(plainYes(text), text).toBe('steps')
  for (const text of ['this step', 'no to this step', 'yes to this step?', 'yes to the first step'])
    expect(plainYes(text), text).toBeNull()
})
