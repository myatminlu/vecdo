/** What the window may ask the app for. Everything else goes to the engine, through packages/client. */
export interface Bridge {
  /** Where the engine listens, started first when it does not run. */
  engine(): Promise<{ url: string; token: string }>
  /** A folder the user picks, `null` when they cancel. */
  pickFolder(): Promise<string | null>
  /** Opens a page of the web in the browser. */
  open(url: string): Promise<void>
  platform: string
  /** The home folder of the user, for paths like ~/Code/shop. */
  home: string | null
}
