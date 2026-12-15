/**
 * The status and headers of each outcome.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { BROWSER_INGEST_OUTCOMES } from '@bymax-one/nest-logger/shared'

import { toHttpAnswer } from './to-http-answer'

describe('toHttpAnswer', () => {
  it('answers each outcome with its status and no header', () => {
    const statuses = BROWSER_INGEST_OUTCOMES.map((outcome) => [
      outcome,
      toHttpAnswer({ outcome, accepted: 0, dropped: 0 })
    ])

    expect(Object.fromEntries(statuses)).toEqual({
      accepted: { status: 204, headers: {} },
      invalid: { status: 400, headers: {} },
      too_large: { status: 413, headers: {} },
      unsupported_media_type: { status: 415, headers: {} },
      origin_refused: { status: 403, headers: {} },
      rate_limited: { status: 429, headers: {} }
    })
  })

  it('6: names the wait in Retry-After', () => {
    expect(
      toHttpAnswer({ outcome: 'rate_limited', accepted: 0, dropped: 0, retryAfterSeconds: 7 })
    ).toEqual({ status: 429, headers: { 'Retry-After': '7' } })
  })
})
