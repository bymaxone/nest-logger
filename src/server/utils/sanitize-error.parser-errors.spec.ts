/**
 * Verifies sanitizeError writes a body parser error kept as `options.cause` as its fixed text.
 *
 * Layer: server/utils, tests.
 */
import { sanitizeError } from './sanitize-error.util'

describe('sanitizeError, on an error whose options hold a body parser error', () => {
  // `options` is what Nest's HttpException keeps, so its `cause` is a link like any other.
  it('writes the cause as the fixed text, and keeps what else the options hold', () => {
    const cause = Object.assign(new SyntaxError('Unexpected token in "SECRET"'), {
      status: 400,
      expose: true,
      type: 'entity.parse.failed',
      body: 'SECRET'
    })
    const error = Object.assign(new Error('failed'), {
      options: { cause, description: 'kept' }
    })

    const written = sanitizeError(error) as unknown as {
      options: { cause: Error; description: string }
    }

    expect(written.options.cause.message).toBe('request body could not be parsed')
    expect(written.options.description).toBe('kept')
    expect(JSON.stringify(written)).not.toContain('SECRET')
  })
})
