/**
 * Covers PinoUnexpectedErrorSink: it fits the nest-core sink shape, writes an error entry with the
 * error, method, route and correlationId, leaves out the report traceId and extra fields,
 * normalizes non-error values, and reports a dropped report on stderr.
 * Layer: server/sinks, tests.
 */
import pino from 'pino'
import type { Logger } from 'pino'

import type { UnexpectedErrorReport } from '../interfaces/unexpected-error-sink.interface'
import { PinoLoggerService } from '../services/pino-logger.service'

import { PinoUnexpectedErrorSink } from './pino-unexpected-error.sink'

// Joined at run time: written out, a secret scanner reads the address as a leaked credential.
const USER_INFO = 'user:SECRET'

/**
 * nest-core's 1.6.2 contract, copied with one deliberate change (below). The
 * sink must stay assignable to it without importing nest-core: the assignment
 * in the first test is the compile-time check.
 *
 * `record` is declared as a property, not a method, on purpose: a method
 * signature compares its parameter bivariantly, so a report that stopped
 * guaranteeing a field this sink reads (an optional `route`) would still
 * typecheck. As a property it fails under `strictFunctionTypes`.
 */
interface NestCoreUnexpectedErrorReport {
  readonly error: unknown
  readonly method: string
  readonly route: string
  readonly correlationId?: string
  readonly traceId?: string
}
interface NestCoreUnexpectedErrorSink {
  record: (report: NestCoreUnexpectedErrorReport) => void
}

/** One sink over a logger whose `error` is a non-delegating mock. */
interface Harness {
  readonly sink: PinoUnexpectedErrorSink
  readonly errorSpy: jest.SpyInstance
  /** The payload object handed to `pino.error` by the single expected call. */
  readonly emittedPayload: () => Record<string, unknown>
}

/**
 * Build a fresh {@link Harness}. `error` is replaced by a `jest.fn()` that never
 * calls through, so only the arguments handed to Pino are under test; the
 * silent instance exists to give the remaining methods the `Logger` type
 * without a cast.
 *
 * @param redact - The redactor of the logger, when the case needs one that censors.
 * @returns The sink, the `error` mock and a reader for its single payload.
 */
function createHarness(redact?: ConstructorParameters<typeof PinoLoggerService>[1]): Harness {
  const rawLogger: Logger = pino({ enabled: false })
  const errorSpy: jest.SpyInstance = jest
    .spyOn(rawLogger, 'error')
    .mockImplementation(() => undefined)
  return {
    sink: new PinoUnexpectedErrorSink(new PinoLoggerService(rawLogger, redact)),
    errorSpy,
    emittedPayload: () => {
      expect(errorSpy).toHaveBeenCalledTimes(1)
      return errorSpy.mock.calls[0][0] as Record<string, unknown>
    }
  }
}

describe('PinoUnexpectedErrorSink — nest-core contract', () => {
  let h: Harness

  beforeEach(() => {
    h = createHarness()
  })

  /*
   * The class is bound to nest-core's token by shape alone, so its shape is the
   * contract. Assigning it to the local copy of nest-core's interface fails
   * typecheck when nest-core's report stops providing a field this sink reads.
   */
  it('is structurally assignable to the nest-core sink contract', () => {
    const asNestCore: NestCoreUnexpectedErrorSink = h.sink

    asNestCore.record({ error: new Error('boom'), method: 'GET', route: '/x' })

    expect(h.errorSpy).toHaveBeenCalledTimes(1)
  })
})

describe('PinoUnexpectedErrorSink — entry shape', () => {
  let h: Harness

  beforeEach(() => {
    h = createHarness()
  })

  /*
   * One error-level entry with the stable key, the ORIGINAL error by identity
   * (so the configured `err` serializer keeps its real type, stack and cause),
   * and the request coordinates the report carries.
   */
  it('writes one HTTP_UNEXPECTED_ERROR entry with the error and request coordinates', () => {
    const error = new TypeError('x is undefined')

    h.sink.record({ error, method: 'GET', route: '/invoices/:id', correlationId: 'req-1' })

    expect(h.emittedPayload()).toEqual({
      logKey: 'HTTP_UNEXPECTED_ERROR',
      err: error,
      method: 'GET',
      route: '/invoices/:id',
      correlationId: 'req-1'
    })
    expect(h.emittedPayload()['err']).toBe(error)
    expect(h.errorSpy.mock.calls[0][1]).toBe('x is undefined')
  })

  /*
   * nest-core leaves the key out when no correlation id resolved; the entry
   * must not then carry `correlationId: undefined`.
   */
  it('omits correlationId when the report has none', () => {
    h.sink.record({ error: new Error('boom'), method: 'POST', route: '<unmatched>' })

    expect(Object.keys(h.emittedPayload())).not.toContain('correlationId')
  })
})

describe('PinoUnexpectedErrorSink — what the entry leaves out', () => {
  let h: Harness

  beforeEach(() => {
    h = createHarness()
  })

  /*
   * The trace mixin already stamps the active span's trace id under the
   * configured field. Writing `report.traceId` here would override that field
   * and bypass `shouldAutoInjectTraceContext: false`.
   */
  it('does not write the report traceId', () => {
    h.sink.record({
      error: new Error('boom'),
      method: 'GET',
      route: '/x',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736'
    })

    expect(Object.keys(h.emittedPayload())).not.toContain('traceId')
  })

  /*
   * Only the named coordinates are copied. A report object that carries more
   * than the contract (a future nest-core field, or a caller passing the
   * request) must not smuggle body, headers, query or the raw URL into the
   * entry.
   */
  it('copies nothing from the report beyond the contract fields', () => {
    const report = {
      error: new Error('boom'),
      method: 'GET',
      route: '/x',
      headers: { authorization: 'Bearer secret-token' },
      body: { password: 'hunter2' },
      query: { token: 'reset-code' },
      url: '/x?token=reset-code'
    }

    h.sink.record(report)

    expect(Object.keys(h.emittedPayload()).sort()).toEqual(['err', 'logKey', 'method', 'route'])
    expect(JSON.stringify(h.emittedPayload())).not.toMatch(/secret-token|hunter2|reset-code/)
  })
})

describe('PinoUnexpectedErrorSink — arbitrary thrown values', () => {
  let h: Harness

  beforeEach(() => {
    h = createHarness()
  })

  /*
   * nest-core passes the thrown value uncut, and a thrown value need not be an
   * Error. A string must still produce a readable entry rather than a blank
   * message or a throw.
   */
  it('normalizes a non-error thrown value', () => {
    h.sink.record({ error: 'plain string', method: 'GET', route: '/x' })

    expect(h.emittedPayload()['err']).toEqual({ name: 'UnknownError', message: 'plain string' })
    expect(h.errorSpy.mock.calls[0][1]).toBe('plain string')
  })

  /*
   * The thrown value is arbitrary application data. One whose `name` or
   * `message` getter throws must still produce the entry — degraded to the
   * sanitizer's failure shape — rather than being dropped while detecting
   * whether it is an error at all.
   */
  it('still writes the entry when the thrown value has a throwing getter', () => {
    const hostile = Object.defineProperty({ name: 'Error' }, 'message', {
      enumerable: true,
      get(): string {
        throw new Error('hostile getter')
      }
    })

    h.sink.record({ error: hostile, method: 'GET', route: '/x' })

    expect(h.emittedPayload()).toMatchObject({
      logKey: 'HTTP_UNEXPECTED_ERROR',
      err: { name: 'SanitizeFailed' },
      method: 'GET',
      route: '/x'
    })
  })
})

describe('PinoUnexpectedErrorSink — failure containment', () => {
  let h: Harness
  let stderrSpy: jest.SpyInstance

  beforeEach(() => {
    h = createHarness()
    stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
  })

  afterEach(() => {
    stderrSpy.mockRestore()
  })

  /** The single stderr line the sink wrote when it dropped a report, parsed. */
  const droppedLine = (): Record<string, unknown> => {
    expect(stderrSpy).toHaveBeenCalledTimes(1)
    return JSON.parse(String(stderrSpy.mock.calls[0]?.[0])) as Record<string, unknown>
  }

  /*
   * The sink runs on nest-core's response path. A failing logger (a throwing
   * serializer or destination surfacing synchronously) must not escape.
   */
  it('never throws when the logger throws', () => {
    h.errorSpy.mockImplementation(() => {
      throw new Error('serializer exploded')
    })

    expect(() => {
      h.sink.record({ error: new Error('boom'), method: 'GET', route: '/x' })
    }).not.toThrow()
    expect(h.errorSpy).toHaveBeenCalledTimes(1)
  })

  /*
   * The entry is the only log record of an unhandled exception, so a report that cannot
   * be written must never vanish silently. Stdout is no place for the notice, because the
   * logger is the thing that failed: a dropped report leaves one line on stderr naming
   * what was lost and why, outside the sink set, the way a destination failure does.
   */
  it('writes one stderr line when the logger throws and the report is dropped', () => {
    h.errorSpy.mockImplementation(() => {
      throw new Error('serializer exploded')
    })

    h.sink.record({ error: new Error('boom'), method: 'GET', route: '/x' })

    expect(droppedLine()).toMatchObject({
      level: 'error',
      logKey: 'HTTP_UNEXPECTED_ERROR_DROPPED',
      destination: 'PinoUnexpectedErrorSink',
      err: { type: 'Error', message: 'serializer exploded' },
      msg: 'An unexpected-error report could not be logged and was dropped.'
    })
  })

  /*
   * The message of the error that made the report drop is a copy of the field `err.message`, so it
   * passes the censor of an entry: a credential in the address a destination could not reach must
   * not reach stderr because the line was written by the library. Written for a logger whose
   * redaction names `message`, and for one whose censor cannot answer.
   */
  it('hides in the dropped-report line what the logger censors as a message', () => {
    const censoring = createHarness(() => ({ message: '[REDACTED]' }))
    censoring.errorSpy.mockImplementation(() => {
      throw new Error(`connect to https://${USER_INFO}@host failed`)
    })

    censoring.sink.record({ error: new Error('boom'), method: 'GET', route: '/x' })

    expect(droppedLine()).toMatchObject({ err: { type: 'Error', message: '[REDACTED]' } })
    expect(JSON.stringify(droppedLine())).not.toContain('SECRET')
  })

  it('writes the line, with the message dropped, when the logger cannot censor it', () => {
    const failing = createHarness(() => {
      throw new Error('redaction exploded')
    })
    failing.errorSpy.mockImplementation(() => {
      throw new Error(`connect to https://${USER_INFO}@host failed`)
    })

    failing.sink.record({ error: new Error('boom'), method: 'GET', route: '/x' })

    expect(droppedLine()).toMatchObject({ err: { type: 'Error', message: '' } })
    expect(JSON.stringify(droppedLine())).not.toContain('SECRET')
  })

  /*
   * A hostile report — a getter that throws — must not escape either.
   */
  it('never throws on a report whose fields throw when read', () => {
    const report: UnexpectedErrorReport = { error: new Error('boom'), method: 'GET', route: '/x' }
    Object.defineProperty(report, 'method', {
      get(): string {
        throw new Error('hostile getter')
      }
    })

    expect(() => {
      h.sink.record(report)
    }).not.toThrow()
    expect(h.errorSpy).not.toHaveBeenCalled()
  })

  /*
   * The same contract for a report that cannot be read: nothing reaches the logger,
   * and the drop is still announced on stderr instead of vanishing.
   */
  it('writes one stderr line when the report cannot be read', () => {
    const report: UnexpectedErrorReport = { error: new Error('boom'), method: 'GET', route: '/x' }
    Object.defineProperty(report, 'route', {
      get(): string {
        throw new Error('hostile getter')
      }
    })

    h.sink.record(report)

    expect(h.errorSpy).not.toHaveBeenCalled()
    expect(droppedLine()).toMatchObject({
      logKey: 'HTTP_UNEXPECTED_ERROR_DROPPED',
      err: { type: 'Error', message: 'hostile getter' },
      msg: 'An unexpected-error report could not be logged and was dropped.'
    })
  })

  /*
   * A well-formed report writes nothing to stderr: the new line is for a drop only.
   */
  it('writes nothing to stderr when the report is logged', () => {
    h.sink.record({ error: new Error('boom'), method: 'GET', route: '/x' })

    expect(stderrSpy).not.toHaveBeenCalled()
  })
})

describe('PinoUnexpectedErrorSink — an error of the body parser', () => {
  it('writes the fixed text of its type, with none of its fields', () => {
    const { sink, emittedPayload } = createHarness()
    const error = Object.assign(new SyntaxError('Unexpected token in "SECRET"'), {
      status: 400,
      expose: true,
      type: 'entity.parse.failed',
      body: 'SECRET'
    })

    sink.record({ error, method: 'POST', route: '/echo' })

    const written = emittedPayload()['err'] as Error
    expect(written.message).toBe('request body could not be parsed')
    expect(written).not.toHaveProperty('body')
  })
})
