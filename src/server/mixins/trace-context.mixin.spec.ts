/**
 * Verifies createTraceContextMixin: merging the LogContext store, injecting trace id, span id and trace flags from an
 * active span, and skipping injection for a zero-valued trace id, an invalid span id, no active span or disabled
 * auto-injection. It also covers a trace API that misbehaves on a call and the scopes seen by concurrent calls.
 *
 * Layer: server/mixins, tests.
 */

jest.mock('../utils/otel-detector', () => ({
  ...jest.requireActual('../utils/otel-detector'),
  detectOtelTraceApi: jest.fn()
}))

import pino from 'pino'

import { detectOtelTraceApi, resetBrokenInstallWarning } from '../utils/otel-detector'
import type { OtelTraceApi } from '../utils/otel-detector'

import { LogContextService } from '../services/log-context.service'

import { createTraceContextMixin } from './trace-context.mixin'

// Joined at run time: written out, a secret scanner reads the address as a leaked credential.
const USER_INFO = 'user:SECRET'

const mockedDetect = jest.mocked(detectOtelTraceApi)

const VALID_TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
const SPAN_ID = '00f067aa0ba902b7'
const ZERO_TRACE_ID = '0'.repeat(32)

type SpanContext = { traceId: string; spanId: string; traceFlags: number }
/** `traceFlags` is `unknown` so a single test can feed a malformed (non-numeric) value. */
type RawSpanContext = { traceId: string; spanId: string; traceFlags: unknown }

/** Build a fake OTel trace API around an optional span context. */
function apiWith(context: RawSpanContext | undefined): OtelTraceApi {
  return {
    getActiveSpan: () =>
      context === undefined ? undefined : { spanContext: () => context as SpanContext }
  }
}

const defaultFields = {
  traceIdField: 'traceId',
  spanIdField: 'spanId',
  traceFlagsField: 'traceFlags'
}

describe('createTraceContextMixin', () => {
  let logContext: LogContextService
  // The mixin ignores the logger arg, but the signature requires a PinoLogger.
  const logger = pino({ enabled: false })

  beforeEach(() => {
    logContext = new LogContextService()
  })

  /*
   * With auto-injection off and no active context, the mixin must contribute
   * nothing — proves it never fabricates fields.
   */
  it('returns an empty object with no context and no OTel', () => {
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: false
    })
    expect(mixin({}, 30, logger)).toEqual({})
  })

  /*
   * The AsyncLocalStorage store must be merged into every entry so request
   * identifiers propagate.
   */
  it('merges the LogContext store', () => {
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: false
    })
    logContext.run({ requestId: 'r_1', tenantId: 't_1', userId: 'u_1' }, () => {
      expect(mixin({}, 30, logger)).toMatchObject({
        requestId: 'r_1',
        tenantId: 't_1',
        userId: 'u_1'
      })
    })
  })

  /*
   * An active, valid span must inject traceId/spanId and the 2-hex traceFlags.
   */
  it('injects trace context from an active valid span', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: VALID_TRACE_ID, spanId: SPAN_ID, traceFlags: 1 })
    )
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: true
    })
    expect(mixin({}, 30, logger)).toEqual({
      traceId: VALID_TRACE_ID,
      spanId: SPAN_ID,
      traceFlags: '01'
    })
  })

  /*
   * The all-zeros (no-trace) sentinel must be skipped so logs aren't tagged with
   * a meaningless trace ID.
   */
  it('skips injection when the trace ID is all zeros', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: ZERO_TRACE_ID, spanId: SPAN_ID, traceFlags: 1 })
    )
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: true
    })
    expect(mixin({}, 30, logger)).toEqual({})
  })

  /*
   * A valid trace ID paired with an invalid span ID must skip injection — a
   * half-valid correlation is worse than none.
   */
  it('skips injection when the span ID is invalid', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: VALID_TRACE_ID, spanId: 'not-a-span', traceFlags: 1 })
    )
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: true
    })
    expect(mixin({}, 30, logger)).toEqual({})
  })

  /*
   * shouldAutoInjectTraceContext: false must disable OTel detection entirely, even if
   * a span would otherwise be active.
   */
  it('does not inject when auto-injection is disabled', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: VALID_TRACE_ID, spanId: SPAN_ID, traceFlags: 1 })
    )
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: false
    })
    expect(mixin({}, 30, logger)).toEqual({})
    expect(mockedDetect).not.toHaveBeenCalled()
  })

  /*
   * Custom field names must be honored so consumers can match the OTel Logs
   * Data Model wire format.
   */
  it('honors custom field names', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: VALID_TRACE_ID, spanId: SPAN_ID, traceFlags: 1 })
    )
    const mixin = createTraceContextMixin(logContext, {
      traceIdField: 'trace_id',
      spanIdField: 'span_id',
      traceFlagsField: 'trace_flags',
      shouldAutoInjectTraceContext: true
    })
    expect(mixin({}, 30, logger)).toEqual({
      trace_id: VALID_TRACE_ID,
      span_id: SPAN_ID,
      trace_flags: '01'
    })
  })

  /*
   * traceFlags of 0 (unsampled but recorded) must still be emitted — a falsy
   * value must not be mistaken for "absent".
   */
  it('emits traceFlags even when the value is zero', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: VALID_TRACE_ID, spanId: SPAN_ID, traceFlags: 0 })
    )
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: true
    })
    expect(mixin({}, 30, logger)).toEqual({
      traceId: VALID_TRACE_ID,
      spanId: SPAN_ID,
      traceFlags: '00'
    })
  })

  /*
   * traceFlags larger than a byte must be masked to the low 8 bits so the
   * emitted value is always 2 hex digits (e.g. 511 -> "ff"), never longer than
   * the W3C one-byte format — guards against a malformed span.
   */
  it('masks out-of-range traceFlags to a single byte', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: VALID_TRACE_ID, spanId: SPAN_ID, traceFlags: 511 })
    )
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: true
    })
    expect(mixin({}, 30, logger)).toEqual({
      traceId: VALID_TRACE_ID,
      spanId: SPAN_ID,
      traceFlags: 'ff'
    })
  })

  /*
   * When the API is present but no span is active, the mixin must contribute
   * nothing.
   */
  it('skips injection when no span is active', () => {
    mockedDetect.mockReturnValue(apiWith(undefined))
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: true
    })
    expect(mixin({}, 30, logger)).toEqual({})
  })

  /*
   * A malformed span lacking a numeric traceFlags must still inject traceId/
   * spanId but skip traceFlags rather than throwing on the hot path.
   */
  it('injects ids but skips traceFlags when traceFlags is not a number', () => {
    mockedDetect.mockReturnValue(
      apiWith({ traceId: VALID_TRACE_ID, spanId: SPAN_ID, traceFlags: 'oops' })
    )
    const mixin = createTraceContextMixin(logContext, {
      ...defaultFields,
      shouldAutoInjectTraceContext: true
    })
    const fields = mixin({}, 30, logger)

    expect(fields).toEqual({ traceId: VALID_TRACE_ID, spanId: SPAN_ID })
    // `toEqual` ignores a key whose value is undefined, so absence is asserted on its own.
    expect(Object.keys(fields)).toEqual(['traceId', 'spanId'])
  })
})

describe('createTraceContextMixin — a trace API that misbehaves on a call', () => {
  const logger = pino({ enabled: false })
  let stderrSpy: jest.SpyInstance

  beforeEach(() => {
    resetBrokenInstallWarning()
    stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
  })

  afterEach(() => {
    stderrSpy.mockRestore()
  })

  /** A mixin over `api`, as the factory builds it with auto-injection on. */
  const mixinOver = (
    api: unknown,
    censorMessage?: (text: string) => string
  ): ReturnType<typeof createTraceContextMixin> => {
    mockedDetect.mockReturnValue(api as OtelTraceApi)
    return createTraceContextMixin(new LogContextService(), {
      ...defaultFields,
      shouldAutoInjectTraceContext: true,
      censorMessage
    })
  }

  /** Every stderr line written so far, parsed. */
  const lines = (): Record<string, unknown>[] =>
    stderrSpy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>)

  const validContext = { traceId: VALID_TRACE_ID, spanId: SPAN_ID, traceFlags: 1 }
  const throwing = (): never => {
    throw new Error('hostile trace API')
  }

  const misbehaving: [string, unknown][] = [
    [
      'getActiveSpan throws',
      {
        getActiveSpan: throwing
      }
    ],
    ['the span has no spanContext', { getActiveSpan: () => ({}) }],
    ['spanContext throws', { getActiveSpan: () => ({ spanContext: throwing }) }],
    ['spanContext returns null', { getActiveSpan: () => ({ spanContext: () => null }) }],
    [
      'a trace id getter throws',
      {
        getActiveSpan: () => ({
          spanContext: () => ({
            get traceId(): string {
              return throwing()
            },
            spanId: SPAN_ID,
            traceFlags: 1
          })
        })
      }
    ],
    [
      'the trace flags getter throws after both ids were valid',
      {
        getActiveSpan: () => ({
          spanContext: () => ({
            traceId: VALID_TRACE_ID,
            spanId: SPAN_ID,
            get traceFlags(): number {
              return throwing()
            }
          })
        })
      }
    ]
  ]

  it.each(misbehaving)('never throws, injects nothing and warns once when %s', (_label, api) => {
    /*
     * The mixin runs on every log entry, so whatever the resolved module does when called
     * must never reach the caller. A failure leaves the entry without trace fields, and not
     * half of them: the ids are computed before any is written. It is announced once on
     * stderr like any other broken install, however many entries follow.
     */
    const mixin = mixinOver(api)

    // Strict, because toEqual treats a key holding undefined as missing and would pass
    // an entry that carries a trace field with no value.
    expect(mixin({}, 30, logger)).toStrictEqual({})
    expect(mixin({}, 30, logger)).toStrictEqual({})

    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatchObject({ level: 'warn', logKey: 'LOGGER_OTEL_API_BROKEN' })
  })

  /*
   * The warning is a line the library writes about a failure of the host's own install, and its
   * message is a copy of the field `err.message` of an entry, so it passes the censor the factory
   * gives the mixin, and the same censor reaches the detector that warns first.
   */
  it('hides in the warning what the censor it is given hides', () => {
    const censor = (text: string): string => (text.includes('SECRET') ? '[REDACTED]' : text)
    const mixin = mixinOver(
      {
        getActiveSpan: () => {
          throw new Error(`trace API refused https://${USER_INFO}@host`)
        }
      },
      censor
    )

    expect(mixin({}, 30, logger)).toStrictEqual({})

    expect(JSON.stringify(lines())).not.toContain('SECRET')
    expect(lines()[0]).toMatchObject({ err: { type: 'Error', message: '[REDACTED]' } })
    expect(mockedDetect).toHaveBeenCalledWith(undefined, censor)
  })

  it.each(misbehaving)(
    'still writes the log entry, without trace fields, when %s',
    (_label, api) => {
      /*
       * The loss this guards against is the line itself: a log call whose trace block
       * fails must still produce its entry. Driven through a real Pino instance so the
       * assertion is about the line that reaches the destination, not the mixin's return.
       */
      const lines: string[] = []
      const logged = pino(
        { mixin: mixinOver(api) },
        { write: (chunk: string): void => void lines.push(chunk) }
      )

      logged.info('entry that must survive')

      expect(lines).toHaveLength(1)
      const entry = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>
      expect(entry['msg']).toBe('entry that must survive')
      expect(entry).not.toHaveProperty('traceId')
      expect(entry).not.toHaveProperty('spanId')
      expect(entry).not.toHaveProperty('traceFlags')
    }
  )

  /*
   * The control for the table above: a well-behaved API still stamps all three fields and
   * writes nothing to stderr.
   */
  it('stamps the trace fields and stays silent when the span is well formed', () => {
    const mixin = mixinOver(apiWith(validContext))

    expect(mixin({}, 30, logger)).toEqual({
      traceId: VALID_TRACE_ID,
      spanId: SPAN_ID,
      traceFlags: '01'
    })
    expect(stderrSpy).not.toHaveBeenCalled()
  })
})

describe('createTraceContextMixin — concurrency isolation', () => {
  const logger = pino({ enabled: false })
  const options = { ...defaultFields, shouldAutoInjectTraceContext: true }

  /*
   * The property that matters most and fails most quietly: two requests in
   * flight at once must never see each other's correlation. A leak here
   * attributes one user's log line to another user's trace, and stays invisible
   * until someone investigates an incident with the wrong trace.
   *
   * The mixin reads AMBIENT state, so isolation is not something it can assert
   * about itself — it has to be exercised concurrently, with the scopes
   * deliberately interleaved across await points.
   */
  it('never leaks context between concurrently interleaved scopes', async () => {
    mockedDetect.mockReturnValue(apiWith(undefined))
    const logContext = new LogContextService()
    const mixin = createTraceContextMixin(logContext, options)

    const request = async (id: string): Promise<Record<string, unknown>[]> =>
      logContext.run({ requestId: id }, async () => {
        const seen: Record<string, unknown>[] = [mixin({}, 30, logger)]
        await new Promise((resolve) => setTimeout(resolve, 1))
        seen.push(mixin({}, 30, logger))
        await Promise.all([Promise.resolve(), new Promise((r) => setImmediate(r))])
        seen.push(mixin({}, 30, logger))
        return seen
      })

    const results = await Promise.all([request('r-1'), request('r-2'), request('r-3')])

    results.forEach((samples, index) => {
      samples.forEach((sample) => {
        expect(sample['requestId']).toBe(`r-${index + 1}`)
      })
    })
  })

  /*
   * `Promise.all` inside ONE scope must keep that scope on every branch:
   * AsyncLocalStorage propagates through the continuation, and each branch
   * belongs to the same logical request.
   */
  it('keeps one scope across Promise.all branches', async () => {
    mockedDetect.mockReturnValue(apiWith(undefined))
    const logContext = new LogContextService()
    const mixin = createTraceContextMixin(logContext, options)

    const seen = await logContext.run({ requestId: 'r-parallel' }, async () =>
      Promise.all([
        Promise.resolve().then(() => mixin({}, 30, logger)),
        new Promise((resolve) => setTimeout(resolve, 1)).then(() => mixin({}, 30, logger)),
        (async (): Promise<Record<string, unknown>> => mixin({}, 30, logger))()
      ])
    )

    for (const sample of seen) {
      expect(sample['requestId']).toBe('r-parallel')
    }
  })

  /*
   * Nested spans: the mixin must report the span active AT THE MOMENT OF THE LOG
   * CALL, not the one active when the mixin was built. Reading the wrong level of
   * a trace attaches the line to the wrong operation — and the mixin is built
   * once per logger, so caching the span would be an easy mistake to make.
   */
  it('reports the innermost active span, not the one active at build time', () => {
    const outer = 'a'.repeat(32)
    const inner = 'b'.repeat(32)
    let current: RawSpanContext = { traceId: outer, spanId: 'a'.repeat(16), traceFlags: 1 }
    mockedDetect.mockReturnValue({
      getActiveSpan: () => ({ spanContext: () => current as SpanContext })
    })
    const mixin = createTraceContextMixin(new LogContextService(), options)

    expect(mixin({}, 30, logger)['traceId']).toBe(outer)

    current = { traceId: inner, spanId: 'b'.repeat(16), traceFlags: 1 }
    expect(mixin({}, 30, logger)['traceId']).toBe(inner)
  })
})
