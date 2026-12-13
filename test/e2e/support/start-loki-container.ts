/**
 * Starts a real Loki for the end-to-end suite through the `docker` CLI, so no dependency is added.
 *
 * The image is pinned by digest: every store behaviour the admin surface works around was found
 * against a real store, and a tag that moves would change what the proof proves.
 *
 * Layer: e2e, tests.
 */
import { execFileSync } from 'node:child_process'

/** Loki 3.7.11, by digest. Changing it is a decision with its own review. */
export const LOKI_IMAGE =
  'grafana/loki@sha256:4c86f2ad5003304c8da84d29da2279b04eb999d716f8089c88e4fa4a44b0781e'

/** A running Loki and the way to stop it. */
export interface StartedLoki {
  /** Base URL on the loopback interface, with the port Docker mapped. */
  readonly url: string
  /** Removes the container. */
  stop(): void
}

/** Runs `docker` with literal arguments and returns what it printed, trimmed. */
function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8' }).trim()
}

/** Resolves once `/ready` answers 200, or rejects after `timeoutMs`. */
async function waitUntilReady(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const response = await fetch(`${url}/ready`, { signal: AbortSignal.timeout(2000) })
      if (response.status === 200) return
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error('Loki did not become ready in time')
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

/**
 * Starts the pinned Loki on a random loopback port with its default single-process configuration.
 *
 * @param timeoutMs - How long to wait for readiness. Default 90 seconds.
 * @returns The started store.
 */
export async function startLokiContainer(timeoutMs = 90_000): Promise<StartedLoki> {
  const id = docker('run', '-d', '--rm', '-p', '127.0.0.1::3100', LOKI_IMAGE)
  const stop = (): void => {
    try {
      docker('rm', '-f', id)
    } catch {
      // already gone
    }
  }
  try {
    const mapped = docker('port', id, '3100/tcp').split('\n')[0] ?? ''
    const port = mapped.slice(mapped.lastIndexOf(':') + 1)
    const url = `http://127.0.0.1:${port}`
    await waitUntilReady(url, timeoutMs)
    return { url, stop }
  } catch (error) {
    stop()
    throw error
  }
}
