/**
 * The HTTP answer of a result: a status and, after a rate refusal, `Retry-After`. No body, and no
 * header built from the request.
 *
 * Layer: ingest, http.
 */
import type { BrowserIngestOutcome } from '@bymax-one/nest-logger'

import type { BrowserIngestResult } from '../interfaces/ingest.interface'

const STATUS: Readonly<Record<BrowserIngestOutcome, number>> = Object.freeze({
  accepted: 204,
  invalid: 400,
  origin_refused: 403,
  too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429
})

/**
 * Turns a result into what to answer.
 *
 * @param result - What the ingest returned.
 * @returns The status and headers; answer with no body.
 */
export function toHttpAnswer(result: BrowserIngestResult): {
  status: number
  headers: Record<string, string>
} {
  const { outcome, retryAfterSeconds } = result
  return {
    status: STATUS[outcome],
    headers: retryAfterSeconds === undefined ? {} : { 'Retry-After': String(retryAfterSeconds) }
  }
}
