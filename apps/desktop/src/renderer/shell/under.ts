import { createContext } from 'react'

/**
 * Whether what reads it lies under something else in the frame of the window now, like the chat from which another one
 * was opened in the panel. It stays as it was, and nobody sees it: what only looks, like how this computer is, rests, and a
 * page of the browser, which the system draws over the window, is away.
 */
export const Under = createContext(false)
