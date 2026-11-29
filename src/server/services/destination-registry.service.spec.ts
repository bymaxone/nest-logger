/**
 * Verifies DestinationRegistry init: destinations are initialized and activated, a failing one is
 * reported on stderr and marked in the shared health record, the active list is empty before init,
 * and a boot warning is emitted when trace auto-injection is on and the OTel API is unavailable.
 *
 * Layer: server/services, tests.
 */
jest.mock('../utils/otel-detector', () => ({
  ...jest.requireActual<typeof import('../utils/otel-detector')>('../utils/otel-detector'),
  detectOtelTraceApi: jest.fn()
}))

import pino from 'pino'

import { RESERVED_LOG_KEYS } from '../../shared/constants/reserved-log-keys.constants'
import type { ILogDestination } from '../interfaces/log-destination.interface'

import { applyDefaults } from '../config/default-options'
import { detectOtelTraceApi } from '../utils/otel-detector'

import { DestinationHealth } from './destination-health.service'
import { DestinationRegistry } from './destination-registry.service'
import { PinoLoggerService } from './pino-logger.service'

// Joined at run time: written out, a secret scanner reads the address as a leaked credential.
const USER_INFO = 'user:SECRET'

/** Build a mock destination with optional lifecycle hooks. */
function makeDestination(
  name: string,
  hooks: {
    onInit?: () => Promise<void> | void
    onShutdown?: () => Promise<void> | void
  } = {}
): ILogDestination {
  return { name, write: jest.fn(), ...hooks }
}

describe('DestinationRegistry', () => {
  // Built in a hook, not in the describe body: a throw here then fails the cases of this block
  // instead of the loading of the whole file.
  let options: ReturnType<typeof applyDefaults>
  beforeAll(() => {
    options = applyDefaults({ service: { name: 'app', version: '1.0.0' } })
  })
  let logger: PinoLoggerService
  let errorSpy: jest.SpyInstance
  let infoSpy: jest.SpyInstance
  let stderrSpy: jest.SpyInstance
  let health: DestinationHealth

  beforeEach(() => {
    // A real but silent Pino instance avoids fabricating a Logger mock (cast-free).
    logger = new PinoLoggerService(pino({ enabled: false }))
    errorSpy = jest.spyOn(logger, 'errorStructured').mockImplementation(() => undefined)
    infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined)
    // Init failures are reported to stderr, never through the logger — the whole
    // point of the fix, since the logger's own sinks are what may have failed.
    stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
    health = new DestinationHealth()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /** The single stderr report emitted for a failed destination, parsed. */
  function reportedInitFailure(): Record<string, unknown> {
    const line = stderrSpy.mock.calls[0]?.[0] as string
    return JSON.parse(line) as Record<string, unknown>
  }

  describe('onModuleInit', () => {
    /*
     * Every registered destination must be initialized and marked active —
     * including one with no onInit hook (the optional-chain must not break it).
     */
    it('initializes every destination and marks them active', async () => {
      const withHook = makeDestination('with-hook', { onInit: jest.fn() })
      const hookless = makeDestination('hookless')
      const registry = new DestinationRegistry([withHook, hookless], logger, options, health)

      await registry.onModuleInit()

      expect(withHook.onInit).toHaveBeenCalledTimes(1)
      expect(registry.getActive()).toEqual([withHook, hookless])
    })

    /*
     * A destination whose onInit throws must be dropped from the active set and
     * reported as LOGGER_DESTINATION_INIT_FAILED — without aborting boot or
     * preventing the healthy destinations from initializing.
     */
    it('skips a failing destination and reports it without blocking the others', async () => {
      const boom = makeDestination('boom', {
        onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
      })
      const healthy = makeDestination('healthy', { onInit: jest.fn() })
      const registry = new DestinationRegistry([boom, healthy], logger, options, health)

      await registry.onModuleInit()

      expect(registry.getActive()).toEqual([healthy])
      expect(reportedInitFailure()).toMatchObject({
        level: 'error',
        logKey: RESERVED_LOG_KEYS.LOGGER_DESTINATION_INIT_FAILED,
        destination: 'boom',
        err: { type: 'Error', message: 'init-fail' }
      })
    })

    /*
     * The human-readable message is the operator-facing half of the report: it
     * has to say that the destination will receive nothing, AND state the stdout
     * fallback — that last sentence is what tells a developer staring at raw NDJSON
     * where it is coming from. It is library text, so the destination is named in
     * the `destination` field and not in it. Asserted because mutation testing
     * showed the message could be emptied entirely without a test noticing.
     */
    it('explains the consequence and the fallback in the report message', async () => {
      const boom = makeDestination('boom', {
        onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
      })
      const registry = new DestinationRegistry([boom], logger, options, health)

      await registry.onModuleInit()

      const msg = reportedInitFailure()['msg']
      expect(msg).not.toContain('boom')
      expect(reportedInitFailure()['destination']).toBe('boom')
      expect(msg).toContain('failed to initialize')
      expect(msg).toContain('will receive no entries')
      expect(msg).toContain('fall back to raw NDJSON on stdout')
    })

    /*
     * The message of the error that failed `onInit` is a copy of the field `err.message` of an
     * entry, so the registry passes it through the censor of the module options: a credential in
     * the address a destination could not reach must not reach stderr because the library wrote
     * the line. Without a name in `redactPaths` the message is written as it is.
     */
    it.each([
      ['a name in redactPaths hides it', { redactPaths: ['message'] }, '[REDACTED]'],
      ['no name in redactPaths leaves it', {}, `connect to https://${USER_INFO}@host`]
    ])('writes err.message as the options censor it: %s', async (_label, extra, expected) => {
      const censoring = applyDefaults({ service: { name: 'app', version: '1.0.0' }, ...extra })
      const boom = makeDestination('boom', {
        onInit: jest.fn().mockRejectedValue(new Error(`connect to https://${USER_INFO}@host`))
      })

      await new DestinationRegistry([boom], logger, censoring, health).onModuleInit()

      expect(reportedInitFailure()['err']).toEqual({ type: 'Error', message: expected })
    })

    it('hides in the line of a failed onRegistryReady what the options censor', async () => {
      const censoring = applyDefaults({
        service: { name: 'app', version: '1.0.0' },
        redactPaths: ['message']
      })
      const hostile = {
        ...makeDestination('hostile'),
        onRegistryReady: jest.fn(() => {
          throw new Error(`connect to https://${USER_INFO}@host`)
        })
      }

      await new DestinationRegistry([hostile], logger, censoring, health).onModuleInit()

      expect(reportedInitFailure()['err']).toEqual({ type: 'Error', message: '[REDACTED]' })
    })

    /*
     * REGRESSION — the init failure must NOT be reported through the logger. Doing
     * so routes the explanation into the very sink set that just failed: with
     * `destinations` replacing the default stdout sink, a single failing sink
     * produced an application that booted, ran, exited 0 and wrote nothing
     * anywhere — with the diagnostic naming the cause delivered into the dead sink.
     */
    it('reports the failure to stderr and never through the logger', async () => {
      const boom = makeDestination('boom', {
        onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
      })
      const registry = new DestinationRegistry([boom], logger, options, health)

      await registry.onModuleInit()

      expect(stderrSpy).toHaveBeenCalledTimes(1)
      expect(errorSpy).not.toHaveBeenCalled()
    })

    /*
     * A failed destination must be marked in the shared health record — that is
     * what removes it from the write fan-out, which the multistream (built before
     * any onInit ran) cannot do for itself.
     */
    it('marks a failed destination in the shared health record', async () => {
      const boom = makeDestination('boom', {
        onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
      })
      const healthy = makeDestination('healthy', { onInit: jest.fn() })
      const registry = new DestinationRegistry([boom, healthy], logger, options, health)

      await registry.onModuleInit()

      expect(health.isFailed(boom)).toBe(true)
      expect(health.isFailed(healthy)).toBe(false)
      // A healthy sink exists, so nothing needs rescuing.
      expect(health.shouldRescue(boom)).toBe(false)
    })

    /*
     * When EVERY destination fails, one must be elected to rescue entries as raw
     * NDJSON — and the election must happen before announceBootstrap() runs, or
     * the bootstrap entries (including LOGGER_BOOTSTRAP_WARNING, the signal that
     * PII redaction was disabled) are lost exactly when the configuration is
     * already known to be broken.
     */
    it('elects a rescuer before announcing bootstrap when every destination fails', async () => {
      const electedDuringAnnounce: boolean[] = []
      const boom = makeDestination('boom', {
        onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
      })
      infoSpy.mockImplementation(() => {
        electedDuringAnnounce.push(health.shouldRescue(boom))
      })
      const registry = new DestinationRegistry([boom], logger, options, health)

      await registry.onModuleInit()

      expect(health.shouldRescue(boom)).toBe(true)
      expect(electedDuringAnnounce).toEqual([true])
    })

    /*
     * A destination's effective level (minLevel when set, otherwise the module
     * level) must be what is recorded, since the rescuer is elected by level.
     */
    it('records the destination minLevel as its effective level', async () => {
      const quiet: ILogDestination = {
        ...makeDestination('quiet', {
          onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
        }),
        minLevel: 'error'
      }
      const loud = makeDestination('loud', {
        onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
      })
      const registry = new DestinationRegistry([quiet, loud], logger, options, health)

      await registry.onModuleInit()

      // `loud` has no minLevel, so it inherits the module level (debug) and wins
      // the election over `quiet`'s error — despite being registered second.
      expect(health.shouldRescue(loud)).toBe(true)
      expect(health.shouldRescue(quiet)).toBe(false)
    })

    /*
     * A non-Error thrown from onInit (e.g. a bare string) must be coerced into a
     * serializable envelope so the stderr report is always valid NDJSON.
     */
    it('coerces a non-Error onInit failure into a serializable envelope', async () => {
      const weird = makeDestination('weird', {
        onInit: jest.fn().mockRejectedValue('string-failure')
      })
      const registry = new DestinationRegistry([weird], logger, options, health)

      await registry.onModuleInit()

      expect(reportedInitFailure()).toMatchObject({
        err: { type: 'UnknownError', message: 'string-failure' }
      })
    })

    /*
     * REGRESSION — the never-throw contract has to cover READING the rejected
     * value, not just writing the report. A value whose `toString` throws was
     * coerced outside the guard, so the exception escaped the registry's own
     * catch and aborted application bootstrap: the failure handler became a
     * harder failure than the one it was handling.
     */
    it('survives a rejection value that throws while being coerced', async () => {
      const hostile = {
        toString(): string {
          throw new Error('hostile toString')
        }
      }
      const boom = makeDestination('boom', { onInit: jest.fn().mockRejectedValue(hostile) })
      const registry = new DestinationRegistry([boom], logger, options, health)

      await expect(registry.onModuleInit()).resolves.toBeUndefined()
      // Still dropped from the fan-out — the unreadable value must not make the
      // sink look healthy.
      expect(health.isFailed(boom)).toBe(true)
    })

    /*
     * Control characters in a consumer-named destination must not reach a
     * terminal unescaped. `JSON.stringify` escapes C0 and nothing else, so DEL,
     * C1 (U+0085 NEL), U+2028 and U+2029 would survive verbatim into a line an
     * operator reads — enough to forge a rendered entry.
     */
    it('escapes control characters in the reported destination name', async () => {
      const sneaky = makeDestination('evil\u0085forged', {
        onInit: jest.fn().mockRejectedValue(new Error('nope'))
      })
      const registry = new DestinationRegistry([sneaky], logger, options, health)

      await registry.onModuleInit()

      const line = stderrSpy.mock.calls[0]?.[0] as string
      expect(line).not.toContain('\u0085')
      expect(reportedInitFailure()['destination']).toContain('evil')
    })

    /*
     * Reporting a broken sink must never become the crash it exists to prevent —
     * stderr itself can be a closed pipe (`node app | head`), and EPIPE there must
     * be swallowed rather than aborting bootstrap.
     */
    it('survives stderr itself failing', async () => {
      stderrSpy.mockImplementation(() => {
        throw new Error('EPIPE')
      })
      const boom = makeDestination('boom', {
        onInit: jest.fn().mockRejectedValue(new Error('init-fail'))
      })
      const registry = new DestinationRegistry([boom], logger, options, health)

      await expect(registry.onModuleInit()).resolves.toBeUndefined()
    })
  })

  describe('getActive', () => {
    /*
     * Before onModuleInit runs, the active set must be empty (not the registered
     * list) — nothing is "active" until it has successfully initialized.
     */
    it('returns an empty list before initialization', () => {
      const registry = new DestinationRegistry([makeDestination('a')], logger, options, health)
      expect(registry.getActive()).toEqual([])
    })
  })
})

describe('DestinationRegistry — OTel availability warning', () => {
  const mockedDetect = jest.mocked(detectOtelTraceApi)
  let logger: PinoLoggerService
  let warnSpy: jest.SpyInstance

  /** Boot a registry with the given options and capture its structured warnings. */
  async function boot(overrides: Parameters<typeof applyDefaults>[0]): Promise<void> {
    logger = new PinoLoggerService(pino({ enabled: false }))
    warnSpy = jest.spyOn(logger, 'warnStructured').mockImplementation()
    const registry = new DestinationRegistry(
      [],
      logger,
      applyDefaults(overrides),
      new DestinationHealth()
    )
    await registry.onModuleInit()
  }

  /** Warnings whose metadata names the OTel reason. */
  const otelWarnings = (): unknown[] =>
    warnSpy.mock.calls.filter(
      (call) => (call[3] as { reason?: string } | undefined)?.reason === 'OTEL_API_UNAVAILABLE'
    )

  /*
   * REGRESSION — a missing `@opentelemetry/api` used to be indistinguishable from
   * "no active span": both produce entries with no `traceId`. The consumer asked
   * for auto-injection, so the failure to deliver it has to be visible at boot,
   * exactly once, or the misconfiguration is invisible for the life of the
   * process.
   */
  it('warns once when auto-injection is on and the OTel API is unavailable', async () => {
    mockedDetect.mockReturnValue(undefined)

    await boot({ service: { name: 'app', version: '1.0.0' } })

    expect(otelWarnings()).toHaveLength(1)
    // The whole message and the whole metadata object, not a fragment: this line
    // is the only signal that correlation was asked for and cannot be delivered,
    // and half of it going missing would still read as a warning while saying
    // nothing actionable.
    expect(warnSpy).toHaveBeenCalledWith(
      RESERVED_LOG_KEYS.LOGGER_BOOTSTRAP_WARNING,
      'Trace-context auto-injection is enabled but @opentelemetry/api could not be ' +
        'resolved — traceId and spanId will be absent from every entry',
      undefined,
      { reason: 'OTEL_API_UNAVAILABLE', shouldAutoInjectTraceContext: true }
    )
  })

  /*
   * Nothing was asked for, so nothing is missing. A logger with auto-injection
   * off must not nag about an optional peer it was never going to use.
   */
  it('stays silent when auto-injection is disabled', async () => {
    mockedDetect.mockReturnValue(undefined)

    await boot({
      service: { name: 'app', version: '1.0.0' },
      otel: { shouldAutoInjectTraceContext: false }
    })

    expect(otelWarnings()).toHaveLength(0)
  })

  /*
   * The peer resolves, so auto-injection will work — warning here would train
   * consumers to ignore the signal.
   */
  it('stays silent when the OTel API resolves', async () => {
    mockedDetect.mockReturnValue({ getActiveSpan: () => undefined })

    await boot({ service: { name: 'app', version: '1.0.0' } })

    expect(otelWarnings()).toHaveLength(0)
  })
})
