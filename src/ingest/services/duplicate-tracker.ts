/**
 * Counts how often one client repeats one error in a window.
 *
 * Layer: ingest, services. Only a hash of the error is held.
 */
import { createHash } from 'node:crypto'

import type { ClientErrorReport } from '@bymax-one/nest-logger'

import { INGEST_LIMITS } from '../ingest.constants'
import { LruMap } from '../utils/lru-map'

interface Seen {
  start: number
  count: number
}

/** What makes two error reports the same error. An absent stack and an empty one differ. */
function fingerprint(release: string, report: ClientErrorReport): string {
  const frame = report.stack?.split('\n', 1)
  return createHash('sha256')
    .update(JSON.stringify([release, report.name, report.message, frame]))
    .digest('base64')
}

/** The repeats of each client. */
export class DuplicateTracker {
  private readonly clients = new LruMap<LruMap<Seen>>(INGEST_LIMITS.clientKeys)

  constructor(
    private readonly windowSeconds: number,
    private readonly allowed: number
  ) {}

  /**
   * Notes one report.
   *
   * @returns `true` when this client has already sent it `allowed` times in the window.
   */
  isExcess(clientKey: string, release: string, report: ClientErrorReport): boolean {
    if (this.windowSeconds === 0) return false
    let errors = this.clients.get(clientKey)
    if (errors === undefined) {
      errors = new LruMap<Seen>(INGEST_LIMITS.fingerprintsPerClient)
      this.clients.set(clientKey, errors)
    }
    const key = fingerprint(release, report)
    const now = Date.now()
    let seen = errors.get(key)
    if (seen === undefined || now - seen.start >= this.windowSeconds * 1000) {
      seen = { start: now, count: 0 }
      errors.set(key, seen)
    }
    seen.count += 1
    return seen.count > this.allowed
  }
}
