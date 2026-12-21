/**
 * The key of this app, which proves to the engine that an answer comes from the user (`devices.ts` of the engine). It is
 * made and kept by the app itself, outside the window: the window only asks for signatures.
 */
export interface OwnDevice {
  id: string
  name: string
  /** The public half of the key, which says nothing secret. */
  publicKey: string
  /**
   * Whether the key is kept for this signed app alone, like in the keychain of macOS for a release of Vecdo. A build that
   * is not signed says no, and the settings say so.
   */
  tied: boolean
  /** Whether this app has taken over what was allowed before the devices had keys, which it does once. */
  adopted: boolean
  /** Whether the engine has accepted this app before: one that it then no longer knows tells the user. */
  wasAccepted: boolean
}

export interface DeviceBridge {
  own(): Promise<OwnDevice>
  /** Signs the challenge of a connection, and brings this app in with the key of the terminal when there is one. */
  prove(challenge: string): Promise<{ signature: string; introduction: string | null }>
  /** Signs a request that grants something. */
  sign(at: number, method: string, params: unknown): Promise<string>
  /** Remembers that this app took over what was allowed before, or that the engine accepted it. */
  note(what: { adopted?: boolean; wasAccepted?: boolean }): Promise<void>
}
