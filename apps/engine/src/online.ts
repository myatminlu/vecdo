import { connect } from 'node:net'

// Whether the internet is there, before Vecdo tries a turn again after a lost connection or resumes paused tasks, as the
// owner decided on 2026-12-18: while the computer is offline, a turn waits for the network and uses none of its tries.
// It only opens a connection to the host that the CLI itself needs and closes it at once: nothing is sent to a provider.

/** How long a connection may take before the host counts as not reachable. */
const CONNECT_MS = 4_000
/** An answer that is this young is not asked again, like when ten tasks try again at the same moment. */
const FRESH_MS = 3_000

/** A host and its port, like "api.anthropic.com:443" or "[::1]:8080". */
function hostAndPort(address: string, port = 443): { host: string; port: number } | null {
  const [, host, given] = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(address.trim()) ?? []
  return host ? { host, port: given ? Number(given) : port } : null
}

/**
 * Where a connection shows that the internet is there for `host`: `VECDO_NET_PROBE`, a host and port that the user set
 * for a network on which the hosts of the providers cannot be reached directly, or "off" to never look, which counts
 * as always there; else the proxy that the CLIs use too, from the environment; else the host itself.
 */
export function probeOf(
  host: string | null,
  env: NodeJS.ProcessEnv = process.env,
): { host: string; port: number } | null {
  if (env.VECDO_NET_PROBE === 'off') return null
  if (env.VECDO_NET_PROBE) return hostAndPort(env.VECDO_NET_PROBE)
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy
  if (proxy) {
    try {
      const { hostname, port, protocol } = new URL(proxy)
      if (hostname) return { host: hostname, port: Number(port) || (protocol === 'https:' ? 443 : 80) }
    } catch {
      // Not an address: the host itself is asked.
    }
  }
  return host ? hostAndPort(host) : null
}

function reachable({ host, port }: { host: string; port: number }, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const done = (ok: boolean) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(ok)
    }
    const timer = setTimeout(() => done(false), ms)
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** Whether the host that a CLI needs can be reached now. `null`: it needs none, like the echo agent. */
export type Online = (host: string | null) => Promise<boolean>

/** Looks whether a connection can be made, and keeps an answer for a moment. */
export function networkProbe({ connectMs = CONNECT_MS, env = () => process.env } = {}): Online {
  const asked = new Map<string, { at: number; answer: Promise<boolean> }>()
  return (host) => {
    const probe = probeOf(host, env())
    // Nothing to reach: the agent works without the internet.
    if (!probe) return Promise.resolve(true)
    const key = `${probe.host}:${probe.port}`
    const known = asked.get(key)
    if (known && Date.now() - known.at < FRESH_MS) return known.answer
    const answer = reachable(probe, connectMs)
    asked.set(key, { at: Date.now(), answer })
    // Only a yes is kept: a no is asked again at once, so that a network that came back is noticed.
    void answer.then((ok) => {
      if (!ok && asked.get(key)?.answer === answer) asked.delete(key)
    })
    return answer
  }
}
