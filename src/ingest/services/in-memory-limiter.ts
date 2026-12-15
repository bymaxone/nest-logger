/**
 * The limiter of one process: a fixed window for each client and budget.
 *
 * Layer: ingest, services. A refused request spends nothing.
 */
import { INGEST_LIMITS } from '../ingest.constants'
import type {
  BrowserIngestLimitDecision,
  BrowserIngestLimitRequest,
  IBrowserIngestLimiter
} from '../interfaces/limiter.interface'
import { LruMap } from '../utils/lru-map'

interface Window {
  start: number
  used: number
}

/** The default {@link IBrowserIngestLimiter}. */
export class InMemoryIngestLimiter implements IBrowserIngestLimiter {
  // Two budgets per client.
  private readonly windows = new LruMap<Window>(INGEST_LIMITS.clientKeys * 2)

  consume(request: BrowserIngestLimitRequest): BrowserIngestLimitDecision {
    const { clientKey, bucket, cost, limit, windowSeconds } = request
    const key = `${bucket} ${clientKey}`
    const now = Date.now()
    const length = windowSeconds * 1000
    let window = this.windows.get(key)
    if (window === undefined || now - window.start >= length) {
      window = { start: now, used: 0 }
      this.windows.set(key, window)
    }
    if (window.used + cost > limit) {
      return { allowed: false, retryAfterSeconds: Math.ceil((window.start + length - now) / 1000) }
    }
    window.used += cost
    return { allowed: true }
  }
}
