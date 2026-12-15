/**
 * The rate limiter of the ingest, so that instances may share one.
 *
 * Layer: ingest, interfaces.
 */

/** One spend against a client's budget. */
export interface BrowserIngestLimitRequest {
  /** A keyed hash of the client's address. It is not the address. */
  clientKey: string
  /** Which budget is spent. */
  bucket: 'batches' | 'reports'
  /** How much this request spends: 1 batch, or the number of its reports. */
  cost: number
  /** How much the budget holds per window. */
  limit: number
  /** The length of the window. */
  windowSeconds: number
}

/** The answer of a limiter. */
export interface BrowserIngestLimitDecision {
  allowed: boolean
  /** With a refusal, how long the client should wait. */
  retryAfterSeconds?: number
}

/**
 * Spends client budgets. A limiter that throws or rejects refuses the request. It must bound its
 * own calls: the ingest waits for the answer.
 */
export interface IBrowserIngestLimiter {
  consume(
    request: BrowserIngestLimitRequest
  ): BrowserIngestLimitDecision | Promise<BrowserIngestLimitDecision>
}
