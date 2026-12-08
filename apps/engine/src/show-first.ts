/**
 * Whether the user asks to see something first, before anything is built: then the turn only reads and shows, as the
 * owner decided on 2026-12-08, without a button. Only clear words count, because such a turn cannot change anything;
 * the agent understands the rest from its instructions. Words about how the product shows something, like "show a
 * spinner first", are not meant: they ask for "me", or for something before the work starts.
 */
const ASKS = [
  // "show me first", "tell me your plan first", "show me the design first, then build it"
  /\b(show|tell)\s+(me|us)\b[^.!?\n]{0,40}\bfirst\b\s*([.!?,;:)]|$|before\b|and\b|then\b|so\b|please\b)/im,
  // "first show me", "First, tell me"
  /\bfirst\s*,?\s*(show|tell)\s+(me|us)\b/i,
  // "show me before you change anything", "tell me what you would do before you start"
  /\b(show|tell)\s+(me|us)\b[^.!?\n]{0,40}\bbefore\s+(you\s+)?(build|change|implement|edit|code|start|touch|write|do)/i,
  // "before you build it, show me"
  /\bbefore\s+(you\s+)?(build|change|implement|edit|code|start|touch|write)\b[^.!?\n]{0,40}\b(show|tell)\s+(me|us)\b/i,
  // "show it first", "show first"
  /\bshow\s+(it\s+)?first\b\s*([.!?,;:)]|$|before\b|and\b|then\b|please\b)/im,
  // "give me options", "show me three mock-ups"
  /\b(give|show)\s+(me|us)\s+(some\s+|a\s+few\s+|the\s+|your\s+|\d+\s+|two\s+|three\s+|four\s+)?(options|choices|mock-?ups?|variants|alternatives)\b/i,
  // "don't change anything yet", "do not build until I say so"
  /\b(don'?t|do\s+not)\s+(build|change|implement|edit|code|touch|write)\s+(anything\s+|it\s+|any\s+code\s+|the\s+code\s+|code\s+)?(yet|until\s+I)\b/i,
  // "UI အရင်ပြပါ", "design တွေကို အရင်ပြပြီးမှ လုပ်ပါ", "မလုပ်ခင် အရင်ပြပါ"; not "skeleton ကို အရင်ပြပါ", which is
  // about the product, nor "အရင်ပြထားတဲ့" (shown before) or "အရင်ပြင်" (fix first)
  /(^|[။!?.\n]\s*|ui|design|plan|mock-?ups?|options?|ရွေးစရာ|ပုံစံ|layout|screens?|wireframes?|pages?|artifacts?|ခင်)\s*(တွေ|များ)?\s*(ကို)?\s*အရင်\s*ပြသ?\s*(ပါ|ပေး|ပြီးမှ|ကြည့်|ဦး|နော်|လေ|[။၊!?.,]|$)/im,
  // "ဘာလုပ်မလဲ အရင်ပြောပြပါ"; not "အရင်ပြောင်း" (change first)
  /အရင်\s*ပြော(ပြ)?\s*(ပါ|ပေး|ပြီးမှ|ဦး|နော်|လေ|[။၊!?.,]|$)/m,
]

export function asksToSeeFirst(text: string): boolean {
  return ASKS.some((pattern) => pattern.test(text))
}
