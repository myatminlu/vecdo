import type { Language } from '@/words/languages'

// What stands in the demo, all of it made up, in both languages.

interface Told {
  name: string
  now: string
  parts?: string[]
  /** What was said in the task, the user and the agent in turn, as `demo.ts` says who. */
  said?: string[]
}
export interface DemoWords {
  tasks: Record<
    | 'pay'
    | 'orders'
    | 'report'
    | 'find'
    | 'images'
    | 'version'
    | 'sms'
    | 'logo'
    | 'library'
    | 'price'
    | 'backup'
    | 'mail',
    Told
  >
  inMain: string
  image: (n: number) => string
  asks: {
    pay: { text: string; options: string[] }
    orders: { text: string }
    report: { text: string; why: string; options: string[] }
    /** Of a task that the user made in the demo. */
    merge: (name: string) => string
  }
  ideas: string[]
  automations: { name: string; when: string; may: string }[]
  /** What a task that the user makes in the demo does, one after the other. */
  steps: { read: string; write: string; check: string; pull: string; done: string }
  answered: string
  told: string
  paused: string
  bot: {
    ask: string
    answer: string
    what: (working: string[], waits: number) => string
    today: (names: string[]) => string
    wrong: (name: string | null) => string
    started: (name: string) => string
    /** Once the task that it started waits for the user. */
    ready: (name: string) => string
    /** To what the user wrote about a task, over the card of that. */
    passedOn: (name: string) => string
    stands: (name: string) => string
    /** To a wish for a task that asks the user something first. */
    asks: (name: string) => string
    /** To a question that it has no answer to. */
    knows: (questions: readonly string[]) => string
    stopped: string
  }
}

const en: DemoWords = {
  tasks: {
    pay: {
      name: 'Fix the payment page',
      now: 'What to show when it fails',
      parts: ['Make the button visible again', 'What it says when it fails', 'Try it on 3 phones'],
      said: ['The button is below the screen', 'The button is visible again.'],
    },
    orders: {
      name: 'Orders page',
      now: 'Waits to be merged into main',
      parts: ['Easy to read on a small phone', 'A search field'],
      said: [
        'Add a search field',
        'It is there. You can search by name, phone number or order number. Try it here:\n\nhttps://example.com',
      ],
    },
    report: {
      name: 'Report API',
      now: '2 tests still fail',
      parts: ['From 4 seconds down to 0.9', 'Compare months', 'Change the calendar'],
      said: ['18 tests pass, 2 are left.'],
    },
    find: {
      name: 'Test the search',
      now: 'Searching by phone number',
      parts: ['Search by name', 'Search by order number', 'Search by phone number', 'With 10,000 orders'],
      said: ['Try if I can search by phone number', 'I test it in 4 parts.'],
    },
    images: {
      name: 'Make the photos smaller',
      now: '',
      parts: ['31 photos are smaller', 'The other 9', 'See if the page is faster'],
      said: ['The page went from 6.2 MB to 1.4 MB.'],
    },
    version: {
      name: 'Prepare version 2.4',
      now: 'Waits for the checks on GitHub',
      parts: ['List what changed', 'The checks on GitHub'],
      said: ['GitHub is checking it. I will tell you when it is done.'],
    },
    sms: { name: 'Try the SMS', now: 'Paused by you' },
    logo: {
      name: 'New logo',
      now: 'It is in main',
      parts: ['Put in the new logo', 'Look at it on a phone and a Mac'],
      said: ['Done. It goes with the new sign of the shop.'],
    },
    library: { name: 'Library update', now: 'It is in main' },
    price: { name: 'Fix the prices', now: 'It is in main' },
    backup: { name: 'Check the backups', now: 'A report, no pull request needed' },
    mail: { name: 'Weekly email', now: 'It is in main' },
  },
  inMain: 'It is in main',
  image: (n) => `Photo ${n} of 40`,
  asks: {
    pay: {
      text: 'What should we show when a payment fails?',
      options: ['A button to try again', 'Why it failed', 'The phone number of the shop'],
    },
    orders: { text: 'Merge the orders page into main?' },
    report: {
      text: '2 tests still fail. What next?',
      why: 'It tried 3 times. The old database may be the reason.',
      options: ['Let it try again', 'Try with a new database', 'Leave it for now'],
    },
    merge: (name) => `Merge “${name}” into main?`,
  },
  ideas: [
    'Put these 3 bags in the shop',
    'Send a thank-you message after an order',
    'Show the monthly sales as a table',
    'Use the new photo of the shop front',
    'Let customers choose when it is delivered',
    'A search on the blog',
    'Offer gift wrapping',
    'Dark mode',
  ],
  automations: [
    { name: 'Morning summary', when: 'Every day at 6:00 AM', may: 'Only report' },
    { name: 'Sort new issues', when: 'For each new GitHub issue', may: 'Ask first' },
    { name: 'Find why CI failed', when: 'When CI fails', may: 'Only report' },
  ],
  steps: {
    read: 'Reading the code',
    write: 'Writing the change',
    check: 'Running the tests',
    pull: 'Opening a pull request',
    done: 'The pull request is open',
  },
  answered: 'Thanks, I go on with that.',
  told: 'Got it. I do that next.',
  paused: 'Paused by you',
  bot: {
    ask: 'How far is the orders page?',
    answer: 'All checks passed. It only has to be merged into main.',
    what: (working, waits) => {
      const waiting = waits === 1 ? '1 waits for you.' : `${waits} wait for you.`
      if (working.length === 0) {
        return `Nothing is working now. ${waits === 0 ? 'Nothing waits for you either.' : waiting}`
      }
      const works = working.length === 1 ? '1 task is' : `${working.length} tasks are`
      return `${works} working: ${working.join(', ')}.${waits === 0 ? '' : ` ${waiting}`}`
    },
    today: (names) =>
      names.length === 0
        ? 'Nothing is done yet today.'
        : `${names.length === 1 ? '1 is' : `${names.length} are`} done today: ${names.join(', ')}.`,
    wrong: (name) =>
      name ? `Yes, one: “${name}”. 2 tests still fail, and it asks you what next.` : 'No, all is well.',
    started: (name) => `I started a task for that: “${name}”. I will tell you when it is ready.`,
    ready: (name) => `“${name}” is ready. Its pull request waits for you.`,
    passedOn: (name) => `I told “${name}”. I will tell you when it is ready.`,
    stands: (name) => `This is how “${name}” stands.`,
    asks: (name) => `“${name}” asks you something first. Only you answer that, so I told it nothing yet.`,
    knows: (questions) =>
      `I am only a sample Bot, so I know just a few answers: ${questions.map((one) => `“${one}”`).join(', ')}. Tell me what to do, and I start a task for it.`,
    stopped: 'Everything is stopped. Vecdo Bot goes on once you write to it, and each task from its own page.',
  },
}

const my: DemoWords = {
  tasks: {
    pay: {
      name: 'ငွေပေးချေမှု ပြင်တာ',
      now: 'မအောင်မြင်ရင် ဘာပြမလဲ',
      parts: ['ခလုတ်ကို ပြန်မြင်ရအောင် ပြင်တာ', 'မအောင်မြင်ရင် ပြမယ့်စာ', 'ဖုန်း 3 မျိုးနဲ့ စမ်းတာ'],
      said: ['ခလုတ်က အောက်ရောက်သွားလို့ မမြင်ရဘူး', 'ခလုတ်ကို ပြန်မြင်ရအောင် ပြင်ပြီးပါပြီ။'],
    },
    orders: {
      name: 'အော်ဒါစာမျက်နှာ',
      now: 'Merge လုပ်ခွင့် စောင့်နေတယ်',
      parts: ['ဖုန်းသေးသေးမှာ ဖတ်ရလွယ်အောင် ပြင်တာ', 'Search box ထည့်တာ'],
      said: [
        'Search box ထည့်ပေး',
        'ထည့်ပြီးပါပြီ။ နာမည်၊ ဖုန်းနံပါတ်၊ အော်ဒါနံပါတ် သုံးမျိုးနဲ့ ရှာလို့ရတယ်။ ဒီမှာ စမ်းကြည့်ပါ။\n\nhttps://example.com',
      ],
    },
    report: {
      name: 'Report API',
      now: 'Test 2 ခု မအောင်သေးဘူး',
      parts: ['4 စက္ကန့်ကနေ 0.9 စက္ကန့် ဖြစ်သွားပြီ', 'လချုပ် နှိုင်းယှဉ်တာ', 'Calendar ပြောင်းတာ'],
      said: ['Test 18 ခု အောင်ပြီး 2 ခု ကျန်ပါတယ်။'],
    },
    find: {
      name: 'Search စမ်းတာ',
      now: 'ဖုန်းနံပါတ်နဲ့ ရှာကြည့်နေတယ်',
      parts: ['နာမည်နဲ့ ရှာတာ', 'အော်ဒါနံပါတ်နဲ့ ရှာတာ', 'ဖုန်းနံပါတ်နဲ့ ရှာတာ', 'အော်ဒါ 10,000 နဲ့ စမ်းတာ'],
      said: ['ဖုန်းနံပါတ်နဲ့ ရှာလို့ရမရ စမ်းပေး', 'အပိုင်း 4 ခု ခွဲပြီး စမ်းနေပါတယ်။'],
    },
    images: {
      name: 'ပုံတွေ ချုံ့တာ',
      now: '',
      parts: ['ပုံ 31 ခု ချုံ့တာ', 'ကျန်တဲ့ 9 ပုံ ချုံ့တာ', 'စာမျက်နှာ မြန်မမြန် စမ်းတာ'],
      said: ['စာမျက်နှာက 6.2 MB ကနေ 1.4 MB ဖြစ်သွားပြီ။'],
    },
    version: {
      name: 'Version 2.4 ပြင်ဆင်တာ',
      now: 'GitHub check တွေကို စောင့်နေတယ်',
      parts: ['ပြောင်းတာတွေ စာရင်းလုပ်တာ', 'GitHub check တွေ'],
      said: ['GitHub မှာ စစ်နေတယ်။ ပြီးတာနဲ့ ပြောပါမယ်။'],
    },
    sms: { name: 'SMS စမ်းတာ', now: 'သင် ခဏရပ်ထားတယ်' },
    logo: {
      name: 'Logo အသစ်',
      now: 'main ထဲ ရောက်ပြီ',
      parts: ['Logo အသစ် ထည့်တာ', 'ဖုန်းနဲ့ Mac မှာ ကြည့်တာ'],
      said: ['ပြီးပါပြီ။ ဆိုင်းဘုတ်အသစ်နဲ့ လိုက်အောင် လုပ်ထားတယ်။'],
    },
    library: { name: 'Library update', now: 'main ထဲ ရောက်ပြီ' },
    price: { name: 'ဈေးနှုန်း ပြင်တာ', now: 'main ထဲ ရောက်ပြီ' },
    backup: { name: 'Backup စစ်တာ', now: 'Report ပဲ၊ PR မလိုဘူး' },
    mail: { name: 'အပတ်စဉ် email', now: 'main ထဲ ရောက်ပြီ' },
  },
  inMain: 'main ထဲ ရောက်ပြီ',
  image: (n) => `ပုံ ${n} ကို ချုံ့နေတယ်`,
  asks: {
    pay: {
      text: 'ငွေပေးချေမှု မအောင်မြင်ရင် ဘာပြမလဲ',
      options: ['ထပ်စမ်းဖို့ ခလုတ်', 'ဘာကြောင့်လဲ ဆိုတဲ့ စာ', 'ဆိုင်ရဲ့ ဖုန်းနံပါတ်'],
    },
    orders: { text: 'အော်ဒါစာမျက်နှာကို main ထဲ merge လုပ်မလား' },
    report: {
      text: 'Test 2 ခု မအောင်သေးဘူး၊ ဘာဆက်လုပ်မလဲ',
      why: '3 ခါ ပြင်ကြည့်ပြီးပြီ။ Database အဟောင်းကြောင့် ဖြစ်နိုင်တယ်။',
      options: ['ထပ်ပြင်ခိုင်းမယ်', 'Database အသစ်နဲ့ စမ်းခိုင်းမယ်', 'ခဏ ထားလိုက်မယ်'],
    },
    merge: (name) => `“${name}” ကို main ထဲ merge လုပ်မလား`,
  },
  ideas: [
    'ဒီအိတ် 3 မျိုး ဆိုင်ထဲ ထည့်ဖို့',
    'အော်ဒါ ပြီးရင် ဝယ်သူဆီ ကျေးဇူးတင်စာ ပို့ဖို့',
    'လစဉ် အရောင်းစာရင်းကို ဇယားနဲ့ ပြဖို့',
    'ဆိုင်ရှေ့ပုံအသစ် သုံးဖို့',
    'ပို့မယ့်အချိန်ကို ဝယ်သူ ရွေးလို့ရအောင် လုပ်ဖို့',
    'Blog မှာ search ထည့်ဖို့',
    'လက်ဆောင်ထုပ်ပေးတာ ထည့်ဖို့',
    'Dark mode',
  ],
  automations: [
    { name: 'မနက်ခင်း အကျဉ်းချုပ်', when: 'နေ့တိုင်း 6:00 AM', may: 'Report ပဲ တင်မယ်' },
    { name: 'Issue အသစ်တွေ ခွဲတာ', when: 'GitHub issue အသစ်တိုင်း', may: 'အရင် မေးမယ်' },
    { name: 'CI ကျရင် အကြောင်းရင်း ရှာတာ', when: 'CI ကျတိုင်း', may: 'Report ပဲ တင်မယ်' },
  ],
  steps: {
    read: 'Code ကို ဖတ်နေတယ်',
    write: 'ပြင်နေတယ်',
    check: 'Test တွေ run နေတယ်',
    pull: 'Pull request ဖွင့်နေတယ်',
    done: 'Pull request ဖွင့်ပြီးပြီ',
  },
  answered: 'ကျေးဇူးပါ၊ အဲဒီအတိုင်း ဆက်လုပ်မယ်။',
  told: 'ဟုတ်ကဲ့၊ ပြီးတာနဲ့ အဲဒါ လုပ်မယ်။',
  paused: 'သင် ခဏရပ်ထားတယ်',
  bot: {
    ask: 'အော်ဒါစာမျက်နှာ ဘယ်ရောက်ပြီလဲ',
    answer: 'Check အကုန် အောင်ပြီးပြီ။ main ထဲ merge လုပ်ဖို့ပဲ ကျန်တယ်။',
    what: (working, waits) => {
      const waiting = `${waits} ခုက သင့်ကို စောင့်နေတယ်။`
      if (working.length === 0) {
        return `အခု ဘာအလုပ်မှ မရှိဘူး။ ${waits === 0 ? 'သင် လုပ်ပေးစရာလည်း မရှိဘူး။' : waiting}`
      }
      return `Task ${working.length} ခု လုပ်နေတယ်: ${working.join('၊ ')}။${waits === 0 ? '' : ` ${waiting}`}`
    },
    today: (names) => (names.length === 0 ? 'ဒီနေ့ ဘာမှ မပြီးသေးဘူး။' : `ဒီနေ့ ${names.length} ခု ပြီးတယ်: ${names.join('၊ ')}။`),
    wrong: (name) => (name ? `တစ်ခု ရှိတယ်၊ “${name}”။ Test 2 ခု မအောင်သေးလို့ ဘာဆက်လုပ်ရမလဲ မေးထားတယ်။` : 'မရှိဘူး၊ အကုန် အဆင်ပြေတယ်။'),
    started: (name) => `Task တစ်ခု စလိုက်ပြီ: “${name}”။ ပြီးရင် ပြောပါမယ်။`,
    ready: (name) => `“${name}” ပြီးပါပြီ။ PR က သင့်ကို စောင့်နေတယ်။`,
    passedOn: (name) => `“${name}” ကို ပြောပေးလိုက်ပြီ။ ပြီးရင် ပြောပါမယ်။`,
    stands: (name) => `“${name}” ရဲ့ အခြေအနေက ဒီလိုပါ။`,
    asks: (name) => `“${name}” က သင့်ကို အရင် မေးထားတာ ရှိတယ်။ အဲဒါ သင်ပဲ ဖြေရမှာမို့ ဘာမှ မပြောပေးသေးဘူး။`,
    knows: (questions) =>
      `ဒါက စမ်းကြည့်ဖို့ Bot မို့ မေးခွန်း နည်းနည်းပဲ ဖြေတတ်တယ်: ${questions.map((one) => `“${one}”`).join('၊ ')}။ လုပ်စေချင်တာ ရေးလိုက်ရင် task စပေးမယ်။`,
    stopped: 'အကုန် ရပ်လိုက်ပြီ။ စာရေးလိုက်ရင် Vecdo Bot ဆက်လုပ်မယ်။ Task တွေကိုတော့ တစ်ခုချင်းစီရဲ့ စာမျက်နှာကနေ ဆက်ခိုင်းပါ။',
  },
}

export const DEMO: Record<Language, DemoWords> = { en, my }
