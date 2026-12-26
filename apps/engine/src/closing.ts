// How the engine ends in time, whatever it waits for.

/**
 * How long the engine may take to end after it was told to. Its agents, its checks and a merge at GitHub that it is in
 * have seconds of their own for that, so this is only for one that would never end, like when an agent never does: an
 * update waits for it, and no other engine starts while this one still holds the database (2026-12-25). What it leaves
 * is like after a crash: the next engine marks the turns that ran as cut off, and goes on with them.
 */
export const ENDS_WITHIN_MS = 60_000

/** Waits until `closing` is done, but no longer than `withinMs`. Gives whether it was done. */
export async function closesInTime(closing: Promise<void>, withinMs = ENDS_WITHIN_MS): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), withinMs)
  })
  try {
    return await Promise.race([closing.then(() => true as const), late])
  } finally {
    clearTimeout(timer)
  }
}
