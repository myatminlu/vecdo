import { createContext } from 'react'

/**
 * Whether the page has a message box too while the chat of a task is open beside it. Each box says then to whom it writes, so
 * that nobody tells one agent what was meant for the other.
 */
export const TwoChats = createContext(false)
