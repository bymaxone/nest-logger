/**
 * Verifies that the members the redaction captured when its modules loaded are the ones it calls: a
 * `WeakMap`, `WeakSet`, `Object.prototype` or `JSON` member replaced afterwards is never called while
 * a record is written, and an entry over the size bound is still cut while `JSON.stringify` is
 * replaced.
 *
 * Layer: server, tests. Driven through the real factory, in one process, with the member put back.
 */
import { resolveOptions } from './config/resolve-options'
import { buildPinoInstance } from './pino-factory'
import { DestinationHealth } from './services/destination-health.service'
import { LogContextService } from './services/log-context.service'
import { PinoLoggerService } from './services/pino-logger.service'
import { safeMinLevel } from './utils/report-destination-failure.util'
import { createSizeBoundedSerializer } from './utils/truncate-large-entries'

// Held here, because the member being replaced may be the one the harness would restore it with.
const define = Object.defineProperty
const describeMember = Object.getOwnPropertyDescriptor
const apply = Reflect.apply

type Member = (this: unknown, ...args: unknown[]) => unknown

interface Built {
  readonly logger: PinoLoggerService
  readonly lines: string[]
}

/** A logger whose `'paths'` hold reaches a held `Error`, and whose entries are cut at `max` bytes. */
function build(max?: number): Built {
  const lines: string[] = []
  const sink = { name: 'sink', write: (line: unknown) => void (lines[lines.length] = String(line)) }
  const options = resolveOptions({
    service: { name: 'app', version: '1.0.0' },
    redactStrategy: 'paths',
    redactPaths: ['u.pan'],
    ...(max === undefined ? {} : { maxEntrySizeBytes: max })
  })
  const logger = new PinoLoggerService(
    buildPinoInstance(options, new LogContextService(), [sink as never], new DestinationHealth())
  )
  return { logger, lines }
}

/** Whether a record is being written: a call made while a logger is built is not counted. */
let writing = false

/** Records that reach each captured member: a held `Error`, a chain of causes, and a large one. */
function write(logger: PinoLoggerService): void {
  writing = true
  try {
    writeRecords(logger)
  } finally {
    writing = false
  }
}

function writeRecords(logger: PinoLoggerService): void {
  const held = new TypeError('failed')
  define(held, 'inner', { value: { pan: 'x' } })
  define(held, 'toJSON', { value: () => ({ message: 'failed', code: 'E1' }) })
  logger.warn({ u: held } as never)
  const first = new Error('first')
  const second = new Error('second', { cause: first })
  const both = new AggregateError([second, first], 'both', { cause: second })
  logger.warn({ err: both, other: both } as never)
  logger.error(Object.assign(new Error('large'), { detail: 'x'.repeat(5000) }), 'ctx')
}

/** What the logger writes while `holder[key]` is `replacement`, for a logger built before and inside. */
function writtenWith(holder: object, key: string, replacement: Member, max?: number): string[][] {
  const prebuilt = build(max)
  const original = describeMember(holder, key) as PropertyDescriptor
  define(holder, key, { ...original, value: replacement })
  try {
    write(prebuilt.logger)
    const inside = builtOrRefused(max)
    if (inside !== undefined) write(inside.logger)
    return [prebuilt.lines, inside?.lines ?? []]
  } finally {
    define(holder, key, original)
  }
}

/** A logger built while a member is replaced, or nothing when building it is refused. */
function builtOrRefused(max?: number): Built | undefined {
  try {
    return build(max)
  } catch {
    return undefined
  }
}

const CAPTURED = [
  ['WeakMap.prototype.get', WeakMap.prototype, 'get'],
  ['WeakMap.prototype.set', WeakMap.prototype, 'set'],
  ['WeakMap.prototype.delete', WeakMap.prototype, 'delete'],
  ['WeakSet.prototype.add', WeakSet.prototype, 'add'],
  ['WeakSet.prototype.has', WeakSet.prototype, 'has'],
  ['Object.prototype.propertyIsEnumerable', Object.prototype, 'propertyIsEnumerable']
] as const

describe('a member the redaction captured when it loaded', () => {
  /**
   * Given each member replaced after the logger is imported by one that answers as the original does
   * and counts its calls
   * When a logger built before it, and one built inside it, write records that reach the member
   * Then the replacement is never called while a record is written, and as many lines are written as
   *   with nothing replaced
   */
  it.each(CAPTURED)('does not call %s as it is read after the load', (_name, holder, key) => {
    const expected = build()
    write(expected.logger)
    const original = Reflect.get(holder, key) as Member
    let calls = 0
    const counted = function (this: unknown, ...args: unknown[]): unknown {
      if (writing) calls++
      return apply(original, this, args)
    }

    const [prebuilt, inside] = writtenWith(holder, key, counted)

    expect(calls).toBe(0)
    expect(prebuilt).toHaveLength(expected.lines.length)
    expect(inside).toHaveLength(expected.lines.length)
  })

  /**
   * Given `JSON.stringify` replaced after the load by one that writes a short text whenever it is given
   * a replacer function, and answers as the original otherwise
   * When a logger that cuts entries at 1000 bytes writes an entry far over that
   * Then no part of that entry is written past the size bound
   */
  it('writes nothing over the size bound while JSON.stringify is replaced', () => {
    const original = JSON.stringify
    const short = function (this: unknown, ...args: unknown[]): unknown {
      return typeof args[1] === 'function' ? '{}' : apply(original, this, args)
    }

    for (const lines of writtenWith(JSON, 'stringify', short, 1000)) {
      expect(lines.join('\n')).not.toContain('x'.repeat(300))
    }
  })

  /**
   * Given the same replacement, which counts its calls, and the size bound called on its own, without
   * the check that runs before each record
   * When it is given a value far over the bound
   * Then the value is cut, and the replacement is never called
   */
  it('cuts a value by the JSON.stringify captured at load', () => {
    const serialize = createSizeBoundedSerializer((value: unknown) => value, 1000)
    const original = describeMember(JSON, 'stringify') as PropertyDescriptor
    let calls = 0
    const short = function (this: unknown, ...args: unknown[]): unknown {
      calls++
      return typeof args[1] === 'function' ? '{}' : apply(original.value as Member, this, args)
    }
    define(JSON, 'stringify', { ...original, value: short })
    let cut: unknown
    try {
      cut = serialize({ detail: 'x'.repeat(5000) })
    } finally {
      define(JSON, 'stringify', original)
    }

    expect(cut).toMatchObject({ _truncated: true, _originalSize: 5013 })
    expect(calls).toBe(0)
  })

  /**
   * Given each `WeakMap` member the level of a destination is pinned with replaced after the load by
   * one that answers as the original does and counts its calls
   * When the level of a destination is read twice
   * Then the replacement is never called, and both reads answer the level the destination declared
   */
  it.each(['has', 'get', 'set'] as const)(
    'pins the level of a destination without calling WeakMap.prototype.%s as it is read after the load',
    (key) => {
      const holder = WeakMap.prototype
      const original = describeMember(holder, key) as PropertyDescriptor
      let calls = 0
      const counted = function (this: unknown, ...args: unknown[]): unknown {
        calls++
        return apply(original.value as Member, this, args)
      }
      const destination = { minLevel: 'warn' as const }
      define(holder, key, { ...original, value: counted })
      let levels: unknown[]
      try {
        levels = [safeMinLevel(destination), safeMinLevel(destination)]
      } finally {
        define(holder, key, original)
      }

      expect(levels).toEqual(['warn', 'warn'])
      expect(calls).toBe(0)
    }
  )
})
