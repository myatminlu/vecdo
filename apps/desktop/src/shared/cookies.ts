// Bringing the sign-ins of the user's own browser into the browser of Vecdo, site by site, without Electron, so that the
// window, the app and the tests share it.

/** A profile of a browser on this computer whose cookies can be brought in, like "Chrome · Work". */
export interface ImportProfile {
  /** Like `chrome/Profile 1`. */
  id: string
  browser: string
  name: string
}

/**
 * How a site is offered: `usual` ticked, `sensitive` unticked at first, like email and banks, as the owner chose on
 * 2026-12-09, and `never` not at all: the sign-ins of Claude, ChatGPT and Google, which Vecdo never reads or stores.
 */
export type SiteKind = 'usual' | 'sensitive' | 'never'

/** A site of a profile, with how many cookies it has. Never their values. */
export interface ImportSite {
  site: string
  cookies: number
  kind: SiteKind
  /** Why it is unticked or left out, like "Email". */
  why: string | null
  /** When the browser last sent one of its cookies, in milliseconds, `0` when it does not say. */
  usedAt: number
}

/** What an import did. */
export interface ImportResult {
  sites: number
  cookies: number
  /** Cookies that could not be read or kept, like those of an older format. */
  failed: number
}

/** A site that was brought in, for the list in the menu of the browser, where it can be taken out again. */
export interface ImportedSite {
  site: string
  browser: string
  at: number
}

/**
 * Endings under which each name is a site of its own, like `shop.co.uk` and `my-app.vercel.app`. A short list instead of
 * the whole list of public suffixes, enough to group the cookies of a browser by site.
 */
const SHARED_ENDINGS = new Set([
  ...['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'ne.jp', 'or.jp'],
  ...['co.in', 'co.kr', 'co.th', 'in.th', 'co.za', 'co.id', 'com.br', 'com.cn', 'com.hk', 'com.sg', 'com.my', 'com.tw'],
  ...['com.vn', 'com.ph', 'com.tr', 'com.mx', 'com.ar', 'com.mm', 'net.mm', 'org.mm', 'edu.mm', 'gov.mm'],
  ...['github.io', 'vercel.app', 'netlify.app', 'herokuapp.com', 'pages.dev', 'web.app', 'firebaseapp.com'],
  ...['onrender.com', 'fly.dev', 'railway.app', 'azurewebsites.net', 'cloudfront.net', 'ngrok.io', 'ngrok-free.app'],
])

/** The site of a host of a cookie, like `github.com` for `.api.github.com`. */
export function siteOf(host: string): string {
  const name = host.replace(/^\./, '').toLowerCase()
  if (!name.includes('.') || /^[\d.]+$/.test(name) || name.startsWith('[')) return name
  const parts = name.split('.')
  const ending = parts.slice(-2).join('.')
  return parts.slice(SHARED_ENDINGS.has(ending) ? -3 : -2).join('.')
}

/** The sign-ins of Claude, ChatGPT and Google, which Vecdo never reads or stores (AGENTS.md). */
const NEVER =
  /^(claude\.ai|claude\.com|anthropic\.com|chatgpt\.com|openai\.com|oaistatic\.com|oaiusercontent\.com|google\.[a-z.]+|googleapis\.com|youtube\.com|gemini\.google|antigravity\.google|withgoogle\.com|gstatic\.com)$/

const SENSITIVE: [RegExp, string][] = [
  [
    /^(outlook\.com|live\.com|hotmail\.com|office\.com|office365\.com|yahoo\.com|proton\.me|protonmail\.com|icloud\.com|zoho\.com|fastmail\.com|mail\.ru|yandex\.[a-z.]+|gmx\.[a-z.]+|aol\.com|hey\.com|tuta\.com)$/,
    'Email',
  ],
  [/^(1password\.com|bitwarden\.com|lastpass\.com|dashlane\.com|keepersecurity\.com|nordpass\.com)$/, 'Passwords'],
  [
    /^(okta\.com|auth0\.com|onelogin\.com|microsoftonline\.com|microsoft\.com|apple\.com|duosecurity\.com|jumpcloud\.com|clerk\.com)$/,
    'Sign-in',
  ],
  [
    /bank|^(paypal\.com|stripe\.com|wise\.com|revolut\.com|coinbase\.com|binance\.com|kraken\.com|venmo\.com|cash\.app|chase\.com|citi\.com|hsbc\.[a-z.]+|americanexpress\.com|capitalone\.com|schwab\.com|fidelity\.com|robinhood\.com|kbzpay\.com|wavemoney\.com\.mm|ayapay\.com)$/,
    'Money',
  ],
]

/** Whether a site is brought in like any other, unticked at first, or never. */
export function kindOf(site: string): { kind: SiteKind; why: string | null } {
  if (NEVER.test(site)) return { kind: 'never', why: 'Vecdo never takes the sign-ins of Claude, ChatGPT and Google' }
  for (const [pattern, why] of SENSITIVE) if (pattern.test(site)) return { kind: 'sensitive', why }
  return { kind: 'usual', why: null }
}

/** The sites in the order of the list: unticked ones first, as they are worth a look, then by when they were used. */
export function orderSites(sites: ImportSite[]): ImportSite[] {
  const rank = { sensitive: 0, usual: 1, never: 2 }
  return [...sites].sort((a, b) => rank[a.kind] - rank[b.kind] || b.usedAt - a.usedAt || a.site.localeCompare(b.site))
}
