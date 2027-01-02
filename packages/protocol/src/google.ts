/**
 * Google's own MCP servers for mail and calendar, the only ones that sign in with an OAuth client of the user's own
 * Google Cloud project, as the owner decided on 2026-12-09. The engine asks each for its one scope, which only reads,
 * whatever a client of the engine or a server says.
 */
export interface GoogleServer {
  /** What it is called in Settings, if the user gives it no other name. */
  name: string
  label: string
  /** The address for apps like Vecdo, which show no questions of a server. It has no tool that sends mail. */
  url: string
  scope: string
}

export const GOOGLE_SERVERS: readonly GoogleServer[] = [
  {
    name: 'gmail',
    label: 'Gmail',
    url: 'https://gmailmcp.googleapis.com/mcp/v1self',
    scope: 'https://www.googleapis.com/auth/gmail.readonly',
  },
  {
    name: 'google-calendar',
    label: 'Google Calendar',
    url: 'https://calendarmcp.googleapis.com/mcp/v1self',
    scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
  },
]

/** The server of Google at an address, by its host: every path of it is the same service. */
export function googleServerAt<S extends Pick<GoogleServer, 'url'>>(
  url: string | null,
  servers: readonly S[],
): S | undefined {
  if (url === null || !URL.canParse(url)) return undefined
  const { origin } = new URL(url)
  return servers.find((server) => new URL(server.url).origin === origin)
}

/**
 * Where Google makes such a client on one page: its "personal mode" makes a project, turns on the APIs and the MCP
 * servers, and makes a client for a desktop app that stands for an agent. Only the Google Account that made it can sign
 * in with it, and it needs no review by Google.
 */
export const GOOGLE_CLIENT_PAGE =
  'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true'
