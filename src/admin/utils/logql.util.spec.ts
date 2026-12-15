/**
 * Pins the query pieces: the edges of each bound, the quoting, and the parameter a refusal names.
 *
 * Layer: server, utils, tests. The admin subpath.
 */
import { resolveAdminOptions } from '../config/resolve-admin-options'
import { buildQuery, checkValue, checkWindow, quote, toMillis } from './logql.util'

// Resolved inside a hook: a mutant that makes the resolver throw then fails a test, not the import.
let options: ReturnType<typeof resolveAdminOptions>

beforeAll(() => {
  options = resolveAdminOptions({})
})

const naming = (parameter: string): unknown =>
  expect.objectContaining({
    response: expect.objectContaining({ details: { parameter } })
  })

describe('checkValue', () => {
  // Protects the refusal of the DEL character in a value that reaches the query.
  it('refuses a DEL, naming the parameter', () => {
    expect(() => checkValue('a\u007f', 'requestId')).toThrow(naming('requestId') as Error)
  })

  // Protects the length limit: the limit itself is accepted, one more is not.
  it('accepts a value of exactly the longest length', () => {
    expect(checkValue('x'.repeat(256), 'contains')).toBe('x'.repeat(256))
    expect(() => checkValue('x'.repeat(257), 'contains')).toThrow(naming('contains') as Error)
  })
})

describe('quote', () => {
  // Protects the query against injection: a quote and a backslash stay inside the literal.
  it('escapes a quote and a backslash', () => {
    expect(quote('a"b\\c')).toBe('"a\\"b\\\\c"')
  })
})

describe('buildQuery', () => {
  // Protects the filter list limit: the largest list allowed is accepted.
  it('accepts exactly the largest list of values', () => {
    const levels = Array.from({ length: 32 }, (_, index) => `l${index}`)

    expect(buildQuery(options, { levels })).toContain(`level=~"${levels.join('|')}"`)
  })

  // Protects the answer to a bad trace id: it names the parameter that was refused.
  it('names a trace id that is not one', () => {
    expect(() => buildQuery(options, { traceId: 'zz' })).toThrow(naming('traceId') as Error)
  })
})

describe('toMillis', () => {
  // Protects the lower edge of time: the epoch itself is a valid instant.
  it('accepts the epoch', () => {
    expect(toMillis(0, 'from')).toBe(0)
  })

  // Protects against a time that is neither a number nor a date.
  it('refuses a text', () => {
    expect(() => toMillis('5' as never, 'from')).toThrow(naming('from') as Error)
  })
})

describe('checkWindow', () => {
  // Protects the parameter each refusal of a window names.
  it.each([
    ['from', -1, 5, 100],
    ['to', 0, -1, 100],
    ['to', 5, 5, 100],
    ['to', 0, 101, 100]
  ])('names "%s" for the window %d to %d within %d', (parameter, from, to, max) => {
    expect(() => checkWindow(from, to, max)).toThrow(naming(parameter) as Error)
  })
})
