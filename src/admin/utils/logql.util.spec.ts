/**
 * Pins the query pieces: the edges of each bound, the quoting, and the parameter a refusal names.
 *
 * Layer: server, utils, tests. The admin subpath.
 */
import { resolveAdminOptions } from '../config/resolve-admin-options'
import {
  bucketGrid,
  buildQuery,
  checkStep,
  checkValue,
  checkWindow,
  quote,
  toMillis
} from './logql.util'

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

describe('checkStep', () => {
  const HOUR = 3_600_000

  // Protects the edges of the step: the minimum, and the step that makes exactly 200 buckets.
  it('accepts the minimum step and exactly 200 buckets', () => {
    expect(checkStep(1000, 200_000)).toBe(1000)
    expect(checkStep(HOUR, HOUR)).toBe(HOUR)
  })

  // Protects the refusal of one bucket too many: 201 buckets of the minimum step.
  it('refuses 201 buckets as a limit, naming stepMs', () => {
    expect(() => checkStep(1000, 201_000)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'logger.limit_exceeded' })
      })
    )
  })

  // Protects the minimum on its own: half the minimum tiles a window of 200 buckets exactly, so only
  // the minimum itself can refuse it.
  it('refuses a step under the minimum that tiles the window', () => {
    expect(() => checkStep(500, 100_000)).toThrow(naming('stepMs') as Error)
  })

  // Protects the refusal of a width that cannot tile the window, by one millisecond either way.
  it.each([[999], [1001], [1.5], [Number.NaN], [Number.POSITIVE_INFINITY], ['1000'], [null]])(
    'refuses a step of %p',
    (step) => {
      expect(() => checkStep(step, 200_000)).toThrow(naming('stepMs') as Error)
    }
  )
})

describe('checkStep refusals, exactly', () => {
  const invalid = {
    status: 400,
    response: {
      code: 'logger.invalid_query',
      message: 'The log query is not valid.',
      details: { parameter: 'stepMs' }
    }
  }
  const tooMany = {
    status: 400,
    response: {
      code: 'logger.limit_exceeded',
      message: 'The log query is past a limit.',
      details: { parameter: 'stepMs' }
    }
  }

  // Protects each refusal's code, status, message and parameter, so a step that moves from one
  // refusal to another, or from a refusal to an answer, is seen.
  it.each([
    ['a text', '1000', invalid],
    ['null', null, invalid],
    ['undefined', undefined, invalid],
    ['a float', 1500.5, invalid],
    ['not a number', Number.NaN, invalid],
    ['infinite', Number.POSITIVE_INFINITY, invalid],
    ['past the safe integers', 2 ** 53, invalid],
    ['a bigint', 1000n, invalid],
    ['under the minimum', 500, invalid],
    ['zero', 0, invalid],
    ['negative', -1000, invalid],
    ['a width that does not tile the window', 1001, invalid],
    ['one bucket too many', 1000, tooMany]
  ])('refuses %s with its own code and text', (_name, step, expected) => {
    const windowMs = step === 1000 ? 201_000 : 200_000

    expect(() => checkStep(step, windowMs)).toThrow(expect.objectContaining(expected))
  })
})

describe('buildQuery with a tenant', () => {
  // Protects the tenant filter: a parsed field compared to a quoted value, like the request id.
  it('adds the tenant as a parsed field and a condition', () => {
    expect(buildQuery(options, { tenantId: 't"1' })).toBe(
      '{service_name=~".+"} | json q_tenant="tenantId" | __error__="" | q_tenant="t\\"1"'
    )
  })
})

describe('bucketGrid', () => {
  // Protects the lining up: every evaluation is a multiple of the step, whatever the window starts at.
  it.each([0, 1, 7_000, 59_999, 60_000, -1, -59_999])(
    'makes the evaluations of a window starting at %i multiples of the step',
    (from) => {
      const step = 60_000
      const grid = bucketGrid(from, from + 10 * step, step)

      expect(grid.startMs % step).toBe(0)
      expect(grid.endMs % step).toBe(0)
      expect(grid.startMs).toBe(from + step - 1 + grid.offsetMs)
      expect(grid.endMs).toBe(from + 10 * step - 1 + grid.offsetMs)
      expect(grid.offsetMs).toBeGreaterThanOrEqual(0)
      expect(grid.offsetMs).toBeLessThan(step)
    }
  )

  // Protects the case of a window that already starts on a step: the offset is one millisecond.
  it('offsets a window that starts on a multiple of the step by one millisecond', () => {
    expect(bucketGrid(120_000, 300_000, 60_000)).toEqual({
      startMs: 180_000,
      endMs: 300_000,
      offsetMs: 1
    })
  })
})
