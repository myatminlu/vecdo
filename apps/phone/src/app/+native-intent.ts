import { placeOf } from '@/phone/links'

/** Whatever opens the app from outside, like a link in a message: it opens one of a few places, and never does anything. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return placeOf(path || '/')
}
