/**
 * Verifies that the guard redacts what `child()` and `setBindings()` receive, composes its redaction
 * after the formatters and serializers of the child options, and leaves the rest of the options as
 * the caller wrote them.
 *
 * Layer: server/utils, tests.
 */
import pino from 'pino'
import type { ChildLoggerOptions, Logger as PinoLogger } from 'pino'

import { guardChildBindings } from './guard-child-bindings.util'

/** A redactor that marks what it was given, so a test can see where it ran. */
const mark =
  (name: string) =>
  (value: unknown): unknown =>
    typeof value === 'object' && value !== null
      ? { ...value, [name]: true }
      : `${name}:${String(value)}`

/** A guarded Pino instance with markers for redactors, and the records it writes. */
function build(redactStrategy: 'names' | 'paths' = 'names'): {
  logger: PinoLogger
  lines: () => Array<Record<string, unknown>>
} {
  const written: string[] = []
  const logger = guardChildBindings(
    pino({ base: null, timestamp: false }, { write: (line: string) => void written.push(line) }),
    {
      // `boundMark` is true only when the bag was walked as the root of a record.
      redactBindings: (value, asRoot) => ({ ...(value as object), boundMark: asRoot === true }),
      redactSerialized: mark('serializedMark'),
      formatRecord: (record) => ({ ...record, recordMark: true })
    },
    { redactStrategy }
  )
  return {
    logger,
    lines: () => written.map((line) => JSON.parse(line) as Record<string, unknown>)
  }
}

/** The one line a child built with `options` writes. */
function childLine(
  bindings: Record<string, unknown>,
  options?: ChildLoggerOptions,
  record: Record<string, unknown> = {}
): Record<string, unknown> {
  const { logger, lines } = build()
  logger.child(bindings, options).info(record, 'm')
  return lines()[0] as Record<string, unknown>
}

describe('guardChildBindings', () => {
  it('redacts bindings, with and without options, at every depth', () => {
    const { logger, lines } = build()

    logger.child({ a: 1 }).info('m')
    logger.child({ a: 1 }, { level: 'debug' }).debug('m')
    logger.child({}).child({ b: 2 }).info('m')

    expect(lines()).toMatchObject([
      { a: 1, boundMark: true },
      { a: 1, boundMark: true, level: 20 },
      { b: 2, boundMark: true }
    ])
  })

  it("leaves bindings as passed under 'paths', and still redacts what a callback returns", () => {
    const { logger, lines } = build('paths')
    const at = new Date(0)
    const seen: unknown[] = []

    const child = logger.child(
      { at },
      {
        formatters: { bindings: (b) => (seen.push(b['at']), b) },
        serializers: { account: () => ({}) }
      }
    )
    child.setBindings({ at })
    child.info({ account: 'a1' }, 'm')

    expect(seen).toEqual([at, at])
    expect(seen[0]).toBe(at)
    expect(lines()[0]).toMatchObject({ account: { serializedMark: true } })
    expect(lines()[0]).not.toHaveProperty('boundMark')
  })

  it('redacts what setBindings adds, on the instance and on a child', () => {
    const { logger, lines } = build()
    const child = logger.child({})

    logger.setBindings({ a: 1 })
    child.setBindings({ b: 2 })
    logger.info('m')
    child.info('m')

    expect(lines()).toMatchObject([
      { a: 1, boundMark: true },
      { b: 2, boundMark: true }
    ])
  })

  it('leaves child and setBindings open to a later replacement', () => {
    const { logger } = build()

    for (const name of ['child', 'setBindings']) {
      expect(Object.getOwnPropertyDescriptor(logger, name)).toMatchObject({
        writable: true,
        configurable: true
      })
    }
  })

  it('works with a get planted on Object.prototype after the instance was built', () => {
    // Pino itself cannot build an instance under the planted key, so it is planted afterwards.
    const { logger, lines } = build()
    Object.defineProperty(Object.prototype, 'get', { value: () => undefined, configurable: true })
    try {
      logger
        .child(
          { a: 1 },
          { formatters: { log: (o) => o }, serializers: { account: (id: string) => id } }
        )
        .info({ account: 'a1' }, 'm')
    } finally {
      Reflect.deleteProperty(Object.prototype, 'get')
    }

    expect(lines()[0]).toMatchObject({ a: 1, boundMark: true, account: 'serializedMark:a1' })
  })

  it('leaves missing bindings to Pino', () => {
    const { logger } = build()

    expect(() => logger.child(undefined as never)).toThrow('missing bindings for child Pino')
    expect(() => logger.child(null as never)).toThrow('missing bindings for child Pino')
  })

  it('runs the redaction after the formatters of the child options', () => {
    const line = childLine(
      { a: 1 },
      {
        formatters: {
          bindings: (b) => ({ ...b, hostBound: b['boundMark'] }),
          log: (o) => ({ ...o, hostLogged: !('recordMark' in o) })
        }
      }
    )

    expect(line).toMatchObject({
      hostBound: true,
      boundMark: true,
      hostLogged: true,
      recordMark: true
    })
  })

  it('redacts a field a bindings formatter of the child options brings in', () => {
    const line = childLine({ a: 1 }, { formatters: { bindings: () => ({ fresh: true }) } })

    expect(line).toMatchObject({ fresh: true, boundMark: true })
  })

  it('keeps the formatters the child options do not bring', () => {
    const onlyLog = childLine({ a: 1 }, { formatters: { log: (o) => ({ ...o, own: true }) } })
    const onlyBindings = childLine({ a: 1 }, { formatters: { bindings: (b) => b } })

    expect(onlyLog).toMatchObject({ a: 1, boundMark: true, own: true, recordMark: true })
    expect(onlyBindings).toMatchObject({ a: 1, boundMark: true })
    expect(onlyBindings).not.toHaveProperty('recordMark')
  })

  it('redacts what a level formatter of the child options returns, passing it both arguments', () => {
    const line = childLine(
      {},
      {
        customLevels: { audit: 35 },
        formatters: { level: (label, value) => ({ level: label, value }) }
      }
    )

    expect(line).toMatchObject({ level: 'info', value: 30, serializedMark: true })
  })

  it('does not hand the record formatter what a log formatter returns when that is nothing', () => {
    for (const nothing of [undefined, null]) {
      const line = childLine({}, { formatters: { log: () => nothing as never } }, { a: 1 })

      expect(line).toMatchObject({ msg: 'm' })
      expect(line).not.toHaveProperty('recordMark')
    }
  })

  it('redacts what a serializer of the child options returns, keeping its this', () => {
    const serializers = {
      account: function (this: unknown, id: unknown): unknown {
        return { id, bound: this !== undefined }
      }
    }

    const line = childLine({}, { serializers }, { account: 'a1' })

    expect(line['account']).toEqual({ id: 'a1', bound: true, serializedMark: true })
  })

  it('guards the serializers Pino reads by inheritance', () => {
    const serializers = Object.create({
      inherited: (v: unknown) => `i:${String(v)}`
    }) as NonNullable<ChildLoggerOptions['serializers']>

    const line = childLine({}, { serializers }, { inherited: 'v' })

    expect(line['inherited']).toBe('serializedMark:i:v')
  })

  it('leaves a serializer entry that is not a function as it was', () => {
    const line = childLine({}, { serializers: { account: undefined as never } }, { account: 'a1' })

    expect(line['account']).toBe('a1')
  })

  it.each([
    ['names', 'serializedMark:parent:m'],
    ['paths', 'm']
  ] as const)(
    "under '%s', a child with an undefined msg serializer writes '%s'",
    (strategy, expected) => {
      const { logger, lines } = build(strategy)
      const parent = logger.child(
        {},
        { serializers: { msg: (m: unknown) => `parent:${String(m)}` } }
      )
      const msg = undefined as never

      parent.child({}, { serializers: { msg } }).info('m')

      expect(lines()[0]?.['msg']).toBe(expected)
    }
  )

  it('reads members the options inherit, and copies a frozen object', () => {
    class Options {
      get level(): string {
        return 'debug'
      }
    }
    class Formatters {
      bindings(b: Record<string, unknown>): Record<string, unknown> {
        return { ...b, hostBound: true }
      }
      log(o: Record<string, unknown>): Record<string, unknown> {
        return { ...o, hostLogged: true }
      }
    }
    const options = Object.freeze(
      Object.assign(new Options(), { formatters: Object.freeze(new Formatters()) })
    ) as unknown as ChildLoggerOptions
    const { logger, lines } = build()

    logger.child({}, options).debug('m')

    expect(lines()[0]).toMatchObject({
      hostBound: true,
      boundMark: true,
      hostLogged: true,
      recordMark: true,
      level: 20
    })
  })

  it('ignores formatters and serializers the options only inherit, as Pino does', () => {
    const options = Object.create({
      formatters: { log: () => ({ inheritedLog: true }) },
      serializers: { account: () => 'inherited' }
    }) as ChildLoggerOptions

    const line = childLine({}, options, { account: 'a1' })

    expect(line['account']).toBe('a1')
    expect(line).not.toHaveProperty('inheritedLog')
  })

  it('passes options that are not an object through to Pino', () => {
    expect(childLine({ a: 1 }, null as never)).toMatchObject({ a: 1, boundMark: true })
    expect(childLine({ a: 1 }, 5 as never)).toMatchObject({ a: 1, boundMark: true })
  })

  it('answers as Pino does for formatters or serializers that are set to nothing', () => {
    const { logger } = build()

    expect(() => logger.child({}, { formatters: undefined } as never)).toThrow(TypeError)
    expect(() => logger.child({}, { serializers: undefined } as never)).toThrow(TypeError)
  })
})

describe('guardChildBindings and the serializers of a child', () => {
  /*
   * The types refuse a string as `serializers`, but Pino copies its indexes without a complaint, so
   * a child given one is built and logs as before.
   */
  it('builds a child whose serializers are a primitive', () => {
    const line = childLine({}, { serializers: 'ab' as never }, { account: 'a1' })

    expect(line['account']).toBe('a1')
  })

  it("replaces an inherited serializer under 'names' with an empty entry that is not msg", () => {
    const { logger, lines } = build()
    const parent = logger.child({}, { serializers: { account: () => 'parent' } })

    parent.child({}, { serializers: { account: undefined as never } }).info({ account: 'a1' }, 'm')

    expect(lines()[0]?.['account']).toBe('a1')
  })

  it("redacts under 'names' only what the msg serializer returns as a message", () => {
    const redactSerialized = jest.fn((value: unknown) => value)
    const logger = guardChildBindings(
      pino({ base: null, timestamp: false }, { write: () => undefined }),
      { redactBindings: (value) => value, redactSerialized, formatRecord: (record) => record },
      { redactStrategy: 'names' }
    )
    const same = (value: unknown): unknown => value

    logger.child({}, { serializers: { msg: same, account: same } }).info({ account: 'a1' }, 'hello')

    expect(redactSerialized.mock.calls).toContainEqual(['hello', false, true])
    expect(redactSerialized.mock.calls).toContainEqual(['a1'])
  })
})
