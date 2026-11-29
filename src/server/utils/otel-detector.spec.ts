/**
 * Verifies detectOtelTraceApi returns the trace namespace when @opentelemetry/api resolves, stays silent
 * when it is missing and warns once on stderr when the install is broken, and that isValidTraceId and
 * isValidSpanId accept well-formed hex ids and reject zero, wrong-length and non-hex values.
 *
 * Layer: server/utils, tests.
 */
jest.mock('node:module', () => {
  const actual = jest.requireActual<typeof import('node:module')>('node:module')
  return { ...actual, createRequire: jest.fn(actual.createRequire) }
})

import { createRequire } from 'node:module'

import {
  detectOtelTraceApi,
  isValidSpanId,
  isValidTraceId,
  resetBrokenInstallWarning
} from './otel-detector'

// Joined at run time: written out, a secret scanner reads the address as a leaked credential.
const USER_INFO = 'user:SECRET'

const mockedCreateRequire = jest.mocked(createRequire)

/** The error Node throws when `@opentelemetry/api` itself cannot be resolved. */
const notFound = (): Error =>
  Object.assign(
    new Error("Cannot find module '@opentelemetry/api'\nRequire stack:\n- /app/index.js"),
    { code: 'MODULE_NOT_FOUND' }
  )

describe('detectOtelTraceApi', () => {
  /*
   * When @opentelemetry/api is installed (it is, as a dev dependency), the
   * detector must resolve and return its `trace` namespace.
   */
  it('returns the trace API when the module resolves', () => {
    const requireSpy = jest.fn(
      jest.requireActual<typeof import('node:module')>('node:module').createRequire(__filename)
    )
    mockedCreateRequire.mockReturnValueOnce(requireSpy as unknown as NodeJS.Require)

    const api = detectOtelTraceApi()

    expect(api).toBeDefined()
    expect(typeof api?.getActiveSpan).toBe('function')
    // …and it resolves THAT module. `createRequire` is mocked here, so the resolver ignores what
    // it is handed and the specifier itself was pinned by nothing: rename it and the detector
    // still "works" in this suite while every deployment silently loses its trace correlation,
    // because a failed resolve is swallowed by design.
    expect(requireSpy).toHaveBeenCalledWith('@opentelemetry/api')
  })

  /*
   * Resolution failure must be swallowed and reported as undefined so a missing
   * optional peer dependency never crashes the host app. BOTH anchors have to
   * fail — the detector tries its own module location and then the working
   * directory — so the mock throws for every call rather than once.
   */
  it('returns undefined when every anchor fails to resolve', () => {
    mockedCreateRequire.mockImplementation(() => {
      throw notFound()
    })
    expect(detectOtelTraceApi()).toBeUndefined()
  })

  /*
   * REGRESSION — resolution used to be anchored at `process.cwd()` alone, and
   * that silently disabled ALL trace correlation whenever the working directory
   * was not the application root: a Docker `WORKDIR`, a pnpm/Yarn workspace with
   * hoisted `node_modules`, a monorepo started from the repo root, a serverless
   * bundle. No error, no warning — `traceId` just stopped appearing, precisely
   * where distributed tracing was most likely to be configured.
   *
   * The FIRST anchor must be this module's own path, which is how Node
   * resolution is defined and what every other dependency in the process uses.
   */
  it('anchors resolution at its own module path before the working directory', () => {
    const anchors: string[] = []
    mockedCreateRequire.mockImplementation((from) => {
      anchors.push(String(from))
      throw notFound()
    })

    detectOtelTraceApi()

    // The detector's OWN file, not the spec's and not the working directory.
    expect(anchors[0]).toMatch(/otel-detector\.ts$/)
    expect(anchors[0]).not.toContain('noop.cjs')
  })

  /*
   * The working directory remains the SECOND anchor, deliberately: in a bundled
   * application this module's path is the bundle's, which may sit outside any
   * `node_modules` tree, and there the working directory is the better guess.
   */
  it('falls back to the working directory when the module anchor fails', () => {
    const anchors: string[] = []
    mockedCreateRequire.mockImplementation((from) => {
      anchors.push(String(from))
      throw notFound()
    })

    detectOtelTraceApi()

    expect(anchors).toHaveLength(2)
    expect(anchors[1]).toContain('noop.cjs')
    expect(anchors[1]).toContain(process.cwd())
  })

  /*
   * The behaviour the regression is really about: with a working directory that
   * has no `node_modules` anywhere above it, detection must STILL succeed,
   * because the module anchor does not care where the process was launched.
   */
  it('still resolves under a working directory that cannot reach node_modules', () => {
    // Real resolver, so the assertion is about anchoring rather than about the mock.
    mockedCreateRequire.mockImplementation(
      jest.requireActual<typeof import('node:module')>('node:module').createRequire
    )
    const cwdSpy = jest.spyOn(process, 'cwd').mockReturnValue('/')

    const api = detectOtelTraceApi()

    expect(api).toBeDefined()
    expect(typeof api?.getActiveSpan).toBe('function')
    cwdSpy.mockRestore()
  })
})

describe('detectOtelTraceApi — a failure that is not a missing module', () => {
  let stderrSpy: jest.SpyInstance

  beforeEach(() => {
    resetBrokenInstallWarning()
    stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
  })

  afterEach(() => {
    stderrSpy.mockRestore()
    mockedCreateRequire.mockReset()
    mockedCreateRequire.mockImplementation(
      jest.requireActual<typeof import('node:module')>('node:module').createRequire
    )
  })

  /** Every stderr line written so far, parsed. */
  const lines = (): Record<string, unknown>[] =>
    stderrSpy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>)

  /** A resolver whose `require` throws `failure` for the optional peer. */
  const requireThrows = (failure: unknown) => (): NodeJS.Require =>
    (() => {
      throw failure
    }) as unknown as NodeJS.Require

  /*
   * The designed outcome stays silent: the optional peer is simply not installed, and a
   * logger never warns over an optional peer. Both anchors fail to find it.
   */
  it('stays silent when @opentelemetry/api is not installed', () => {
    mockedCreateRequire.mockImplementation(requireThrows(notFound()))

    expect(detectOtelTraceApi()).toBeUndefined()
    expect(stderrSpy).not.toHaveBeenCalled()
  })

  it.each([
    ['a module that throws while loading', () => new SyntaxError('Unexpected token')],
    [
      'a missing module INSIDE @opentelemetry/api',
      () =>
        Object.assign(
          new Error(
            "Cannot find module 'some-dependency'\nRequire stack:\n- /app/node_modules/@opentelemetry/api/index.js"
          ),
          { code: 'MODULE_NOT_FOUND' }
        )
    ],
    [
      'a resolution error that carries no code',
      () => new Error("Cannot find module '@opentelemetry/api'")
    ],
    [
      'a message that names the module only after other text',
      () =>
        Object.assign(
          new Error(
            "Cannot find module 'other'\nCannot find module '@opentelemetry/api' is mentioned later"
          ),
          { code: 'MODULE_NOT_FOUND' }
        )
    ]
  ])('warns once on stderr for %s, and still returns undefined', (_label, makeFailure) => {
    /*
     * Only a failure to find the peer ITSELF is silent. Anything else is a broken install
     * and says so once, because trace correlation would otherwise be off with no sign: the
     * operator would believe it was on while `traceId` was simply absent.
     */
    const failure = makeFailure()
    mockedCreateRequire.mockImplementation(requireThrows(failure))

    expect(detectOtelTraceApi()).toBeUndefined()

    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatchObject({
      level: 'warn',
      logKey: 'LOGGER_OTEL_API_BROKEN',
      // The report pins the message to one line, escaping the newline.
      err: { type: failure.name, message: failure.message.replaceAll('\n', '\\n') }
    })
    // The line says what to do about it, and is newline-terminated like every stderr record.
    expect(lines()[0]?.['msg']).toBe(
      '@opentelemetry/api is installed but could not be loaded, so traceId and spanId are ' +
        'absent from every entry. Reinstall it, or set otel.shouldAutoInjectTraceContext to false.'
    )
    expect(String(stderrSpy.mock.calls[0]?.[0]).endsWith('\n')).toBe(true)
  })

  /*
   * Once per process: the detector runs at the Pino build and again at bootstrap, and a
   * broken install must not repeat itself on every call.
   */
  it('writes the broken-install warning only once', () => {
    mockedCreateRequire.mockImplementation(requireThrows(new SyntaxError('Unexpected token')))

    detectOtelTraceApi()
    detectOtelTraceApi()
    detectOtelTraceApi()

    expect(lines()).toHaveLength(1)
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['false', false],
    ['zero', 0],
    ['an empty string', ''],
    ['true', true],
    ['a non-empty string', 'api'],
    ['an object with no trace', {}],
    ['an object whose trace is undefined', { trace: undefined }],
    ['an object whose trace is null', { trace: null }],
    ['an object whose trace is a string', { trace: 'trace' }],
    ['an object whose trace has no getActiveSpan', { trace: {} }],
    ['an object whose getActiveSpan is not a function', { trace: { getActiveSpan: 1 } }]
  ])(
    'warns once when the module resolves to %s, an export with no usable trace',
    (_label, exported) => {
      /*
       * A module that resolves but exports no `trace` is a broken install, whatever shape
       * the export has: reading `trace` off `undefined` or `null` throws, and off `false`,
       * `0`, `''` or any other value that is not an object simply yields `undefined`, so the
       * check has to look at the export itself instead of relying on the read to fail.
       */
      mockedCreateRequire.mockImplementation(
        (() => () => exported) as unknown as typeof createRequire
      )

      expect(detectOtelTraceApi()).toBeUndefined()
      expect(lines()).toHaveLength(1)
      expect(lines()[0]).toMatchObject({
        level: 'warn',
        logKey: 'LOGGER_OTEL_API_BROKEN',
        err: {
          type: 'TypeError',
          message: '@opentelemetry/api resolved but exports no usable `trace` namespace'
        }
      })
    }
  )

  /*
   * The control for the table above: an export that carries a `trace` namespace is used as
   * it is, with nothing written to stderr, whatever else the module holds.
   */
  it('returns the trace namespace of a usable export without a warning', () => {
    const trace = { getActiveSpan: () => undefined }
    mockedCreateRequire.mockImplementation((() => () => ({
      trace
    })) as unknown as typeof createRequire)

    expect(detectOtelTraceApi()).toBe(trace)
    expect(stderrSpy).not.toHaveBeenCalled()
  })

  /*
   * A CommonJS module may be a function that carries its namespaces as properties, and that
   * is as usable as an object: only an export with no `trace` is broken.
   */
  it('returns the trace namespace of an export that is a function', () => {
    const trace = { getActiveSpan: () => undefined }
    const exported = Object.assign(() => undefined, { trace })
    mockedCreateRequire.mockImplementation(
      (() => () => exported) as unknown as typeof createRequire
    )

    expect(detectOtelTraceApi()).toBe(trace)
    expect(stderrSpy).not.toHaveBeenCalled()
  })

  /*
   * A failure on the FIRST anchor that the second anchor recovers from is not worth a
   * warning: correlation works.
   */
  it('does not warn when the second anchor resolves the module', () => {
    const real = jest
      .requireActual<typeof import('node:module')>('node:module')
      .createRequire(__filename)
    mockedCreateRequire
      .mockImplementationOnce(requireThrows(new SyntaxError('first anchor is broken')))
      .mockImplementationOnce(() => real)

    expect(detectOtelTraceApi()).toBeDefined()
    expect(stderrSpy).not.toHaveBeenCalled()
  })

  /*
   * A broken first anchor followed by a missing second one still leaves correlation off,
   * and the break is the part worth reporting.
   */
  it('warns when the first anchor is broken and the second finds nothing', () => {
    mockedCreateRequire
      .mockImplementationOnce(requireThrows(new SyntaxError('first anchor is broken')))
      .mockImplementationOnce(requireThrows(notFound()))

    expect(detectOtelTraceApi()).toBeUndefined()
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatchObject({ err: { message: 'first anchor is broken' } })
  })

  /*
   * A bundler that provides no `__filename` makes the first anchor itself throw. That is a
   * property of the environment, not a broken install: with the module absent it stays
   * silent (a bundled application without OpenTelemetry must not be warned at every
   * start), and with the module present the next anchor still finds it.
   */
  it('treats an anchor that cannot be computed as nothing to resolve from', () => {
    const real = jest
      .requireActual<typeof import('node:module')>('node:module')
      .createRequire(__filename)
    const unavailable = (): string => {
      throw new ReferenceError('__filename is not defined')
    }

    mockedCreateRequire.mockImplementation(() => real)
    expect(detectOtelTraceApi([unavailable, () => __filename])).toBeDefined()

    mockedCreateRequire.mockImplementation(requireThrows(notFound()))
    expect(detectOtelTraceApi([unavailable, () => __filename])).toBeUndefined()
    expect(stderrSpy).not.toHaveBeenCalled()
  })

  /*
   * A thrown value whose `code` getter throws cannot be classified as "not found", so it
   * is treated as a broken install and still reported once, with the stand-in error.
   */
  it('treats a failure whose fields cannot be read as a broken install', () => {
    const hostile = {
      get code(): never {
        throw new Error('code getter exploded')
      }
    }
    mockedCreateRequire.mockImplementation(requireThrows(hostile))

    expect(detectOtelTraceApi()).toBeUndefined()
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatchObject({ logKey: 'LOGGER_OTEL_API_BROKEN' })
  })

  /*
   * A cause whose fields cannot be read still produces the one line: the report degrades
   * to the stand-in for the error instead of throwing out of the detector.
   */
  it('reports an unreadable failure with the stand-in error', () => {
    mockedCreateRequire.mockImplementation(requireThrows(Object.create(null)))

    expect(detectOtelTraceApi()).toBeUndefined()
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatchObject({
      logKey: 'LOGGER_OTEL_API_BROKEN',
      err: { type: 'UnknownError', message: 'unreadable value' }
    })
  })

  /*
   * The message of the failure is a copy of the field `err.message` of an entry, so it passes the
   * censor of an entry when the detector is given one. The warning is written once, so the censor of
   * the first caller is the one that counts.
   */
  it('hides in the warning what the censor it is given hides', () => {
    const failure = new SyntaxError(`Unexpected token in https://${USER_INFO}@host/otel.js`)
    mockedCreateRequire.mockImplementation(requireThrows(failure))
    const censor = (text: string): string => (text.includes('SECRET') ? '[REDACTED]' : text)

    expect(detectOtelTraceApi(undefined, censor)).toBeUndefined()

    expect(JSON.stringify(lines())).not.toContain('SECRET')
    expect(lines()[0]).toMatchObject({ err: { type: 'SyntaxError', message: '[REDACTED]' } })
  })

  it('writes the message of the failure as it is when no censor is given', () => {
    const failure = new SyntaxError(`Unexpected token in https://${USER_INFO}@host/otel.js`)
    mockedCreateRequire.mockImplementation(requireThrows(failure))

    expect(detectOtelTraceApi()).toBeUndefined()

    expect(lines()[0]).toMatchObject({ err: { message: failure.message } })
  })
})

describe('isValidTraceId', () => {
  /*
   * A real 32-hex-char trace ID must be accepted.
   */
  it('accepts a valid 32-char trace ID', () => {
    expect(isValidTraceId('4bf92f3577b34da6a3ce929d0e0e4736')).toBe(true)
  })

  /*
   * The all-zeros sentinel (no active trace) must be rejected so it never gets
   * injected into logs.
   */
  it('rejects the all-zeros sentinel', () => {
    expect(isValidTraceId('00000000000000000000000000000000')).toBe(false)
  })

  /*
   * Empty input must be rejected (wrong length).
   */
  it('rejects an empty string', () => {
    expect(isValidTraceId('')).toBe(false)
  })

  /*
   * Too-short IDs must be rejected.
   */
  it('rejects a too-short id', () => {
    expect(isValidTraceId('toosmall')).toBe(false)
  })

  /*
   * Too-long IDs must be rejected (length is exact, not minimum).
   */
  it('rejects a too-long id', () => {
    expect(isValidTraceId('4bf92f3577b34da6a3ce929d0e0e4736toolong')).toBe(false)
  })

  /*
   * A 32-char but non-hex value must be rejected — guards against log-injection
   * payloads smuggled through a malformed trace ID.
   */
  it('rejects a 32-char non-hex id', () => {
    expect(isValidTraceId('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false)
  })

  /*
   * A valid 32-hex id with a non-hex PREFIX must be rejected — pins the leading
   * `^` anchor so a 32-hex substring at the end can't sneak through.
   */
  it('rejects a valid hex run preceded by non-hex characters', () => {
    expect(isValidTraceId('zz4bf92f3577b34da6a3ce929d0e0e4736')).toBe(false)
  })

  /*
   * A valid (non-all-zero) id that merely STARTS and ENDS with a zero must be
   * accepted — pins both anchors of the all-zeros `/^0+$/` reject so a partial
   * (prefix/suffix) zero match cannot reject a legitimate id.
   */
  it('accepts a valid id that is bordered by zeros', () => {
    expect(isValidTraceId('0bf92f3577b34da6a3ce929d0e0e4730')).toBe(true)
  })
})

describe('isValidSpanId', () => {
  /*
   * A real 16-hex-char span ID must be accepted.
   */
  it('accepts a valid 16-char span ID', () => {
    expect(isValidSpanId('00f067aa0ba902b7')).toBe(true)
  })

  /*
   * The all-zeros sentinel must be rejected.
   */
  it('rejects the all-zeros sentinel', () => {
    expect(isValidSpanId('0000000000000000')).toBe(false)
  })

  /*
   * Wrong-length span IDs must be rejected (32 chars is a trace ID, not a span).
   */
  it('rejects a wrong-length id', () => {
    expect(isValidSpanId('4bf92f3577b34da6a3ce929d0e0e4736')).toBe(false)
  })

  /*
   * Non-hex span IDs must be rejected.
   */
  it('rejects a non-hex id', () => {
    expect(isValidSpanId('zzzzzzzzzzzzzzzz')).toBe(false)
  })

  /*
   * A valid (non-all-zero) span id that ENDS in a zero must be accepted — pins
   * the leading anchor of the all-zeros `/^0+$/` reject so a trailing-zero match
   * cannot reject a legitimate span.
   */
  it('accepts a valid span id ending in zero', () => {
    expect(isValidSpanId('00f067aa0ba90230')).toBe(true)
  })
})
