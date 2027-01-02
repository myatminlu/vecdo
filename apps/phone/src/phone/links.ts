// Any app and any page can open a link to Vecdo. So a link chooses one of these places and nothing else: what follows in
// it, like words to send or a task to stop, is dropped before a page could read it.

const PLACES = ['/', '/board', '/bot', '/ideas'] as const
type Place = (typeof PLACES)[number]

export function placeOf(link: string): Place {
  const path = link
    .replace(/^[a-z][a-z0-9+.-]*:\/*/i, '/')
    .replace(/[?#].*$/s, '')
    .replace(/\/+$/, '')
    .toLowerCase()
  return PLACES.find((place) => place === path) ?? '/'
}
