/**
 * The closed set of error codes of the log query surface, pinned as an exact list because it is
 * public API.
 *
 * Layer: server, tests. The admin subpath.
 */
import { LOG_QUERY_ERROR_CODES } from './log-query.errors'

describe('LOG_QUERY_ERROR_CODES', () => {
  it('is the four codes, in order', () => {
    expect(LOG_QUERY_ERROR_CODES).toEqual([
      'logger.store_unavailable',
      'logger.invalid_query',
      'logger.limit_exceeded',
      'logger.not_configured'
    ])
  })
})
