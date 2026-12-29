// Whether a whole message is a yes and nothing else. Where Vecdo shows the user a step that was left out, it says what to
// write there for it (left-steps.ts), as they asked on 2026-12-29: nobody promises them a sentence that is refused again.
// So a yes is known by itself, by this short list, and no model thinks about it. Any other word, a question mark or a
// "but" makes it a message that the independent check reads, also in every language that is not here. Nor is one here that
// says something else too: "go on" may be about the rest of the work, and "ရပါတယ်" is also "no need".

const YES = [
  ...['yes', 'yes please', 'yep', 'yeah', 'yup', 'ok', 'okay', 'sure', 'please do', 'do it', 'do that', 'do so'],
  ...['go ahead', 'allow', 'allow it', 'allow this', 'approve', 'approved', 'run it', 'agreed'],
  ...['ဟုတ်', 'ဟုတ်ကဲ့', 'ဟုတ်တယ်', 'အင်း', 'အိုကေ', 'ကောင်းပြီ', 'ကောင်းပါပြီ'],
  ...['လုပ်', 'လုပ်ပါ', 'လုပ်လိုက်', 'လုပ်လိုက်ပါ', 'လုပ်တော့', 'လုပ်ပေး', 'လုပ်ပေးပါ', 'လုပ်ပေးလိုက်', 'လုပ်ပေးလိုက်ပါ'],
  ...['ခွင့်ပြုတယ်', 'ခွင့်ပြုပါတယ်', 'ခွင့်ပြုလိုက်', 'ခွင့်ပြုလိုက်ပါ', 'သဘောတူတယ်', 'သဘောတူပါတယ်'],
]

/** The letters alone: what only ends or parts a sentence says nothing. Any other sign, like a question mark, stays. */
const lettersOf = (text: string): string =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s\u200b-\u200d\ufeff.,!၊။]+/g, '')

// One after the other they are still a yes, like "ok, do it". The longer ones first, so that none is taken in half.
const YESES = `(?:${YES.map(lettersOf)
  .toSorted((one, other) => other.length - one.length)
  .join('|')}){1,3}`
const ONLY_YES = new RegExp(`^${YESES}$`, 'u')
/** What Vecdo tells them to write for the steps that it shows (`SAY_STEPS` of the protocol), and the same in Burmese. */
const TO_STEPS = new RegExp(
  `^(?:${YESES}(?:to|do)?(?:this|the|these|all)(?:these)?step(s)?|${lettersOf('ဒီအဆင့်')}(တွေ)?(?:အားလုံး)?(?:ကို)?${YESES})$`,
  'u',
)

/**
 * `yes`: a yes and nothing else. `step` and `steps`: one that says itself that it is to the step that Vecdo showed, or to
 * all of them.
 */
export function plainYes(text: string): 'yes' | 'step' | 'steps' | null {
  if (text.length > 60) return null
  const letters = lettersOf(text)
  if (ONLY_YES.test(letters)) return 'yes'
  const to = TO_STEPS.exec(letters)
  return to && (to.slice(1).some(Boolean) ? 'steps' : 'step')
}
