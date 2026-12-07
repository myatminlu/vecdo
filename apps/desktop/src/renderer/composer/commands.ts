// What the composer does itself instead of sending it to the agent. No React here, so that tests can check it.

/** `mcp`: the MCP servers, which agents tell people to see with "/mcp" in their own CLIs. */
export type Command = 'mcp'

/** The command a message is, or `null` for a message to the agent. */
export const ownCommand = (text: string): Command | null => (/^\/mcp(\s|$)/i.test(text.trim()) ? 'mcp' : null)
