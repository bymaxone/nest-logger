/**
 * Verifies that the built-ins the redaction reads are the ones the logger was imported with: one replaced
 * afterwards (`Set.prototype.has` that answers `undefined`, a `toLowerCase` that does nothing, the `next`
 * of a string iterator that is always done) makes a record be dropped and a URL path be redacted whole,
 * and never lets a secret through. Each replacement is made around a logger built and used inside it,
 * and around one built before it.
 *
 * Layer: server, tests. Driven through the real factory, in one process, with the member put back.
 */
import { resolveOptions } from './config/resolve-options'
import {
  GUARDED_BUILTINS,
  allMatches,
  capturedSet,
  pinoBuiltinsIntact,
  replaceAllText
} from './utils/captured-builtins.util'
import {
  normalizeUrl,
  scrubSecretSegments,
  secretPathSegments,
  withoutRequestSecrets
} from './utils/normalize-url.util'
import { buildPinoInstance } from './pino-factory'
import { DestinationHealth } from './services/destination-health.service'
import { LogContextService } from './services/log-context.service'
import { PinoLoggerService } from './services/pino-logger.service'

// Held here, because the member being replaced may be the one the harness would restore it with.
const define = Object.defineProperty
const describeMember = Object.getOwnPropertyDescriptor
const remove = Reflect.deleteProperty

const TOKENS = [
  'sEcReT1xyz',
  'sEcReT2xyz',
  'sEcReT3xyz',
  'sEcReT4xyz',
  'sEcReT5xyz',
  'sEcReT6xyz',
  'sEcReT7xyz',
  'sEcReT8xyz',
  'sEcReT9xyz'
]
const LEAK = /sEcReT\d+xyz/

interface Built {
  readonly logger: PinoLoggerService
  readonly lines: string[]
}

/** A logger and the lines it writes; `message` and `custom` are names to hide. */
function build(): Built {
  const lines: string[] = []
  const sink = { name: 'sink', write: (line: unknown) => void (lines[lines.length] = String(line)) }
  const options = resolveOptions({
    service: { name: 'app', version: '1.0.0' },
    redactPaths: ['custom', 'message', 'customKey']
  })
  const logger = new PinoLoggerService(
    buildPinoInstance(options, new LogContextService(), [sink as never], new DestinationHealth())
  )
  return { logger, lines }
}

/** A record with a secret under a default name, a configured name, a nested name, and in an error. */
function write(logger: PinoLoggerService): void {
  logger.warn({
    event: 'E',
    password: TOKENS[0],
    token: TOKENS[1],
    custom: TOKENS[2],
    meta: { apiKey: TOKENS[3], nested: { secret: TOKENS[4] } },
    // Spellings of the configured name `customKey`, which are folded to be compared: ASCII, then not.
    custom_key: TOKENS[6],
    'CUSTOM-KEY': TOKENS[7],
    'custom​Key': TOKENS[8]
  } as never)
  logger.error(new Error(`${TOKENS[5] ?? ''} boom`), 'ctx')
}

type Replacement = (this: unknown, ...args: unknown[]) => unknown

/** What the logger writes while `holder[key]` is replaced by `replacement`, which answers nothing. */
function writtenWith(
  holder: object,
  key: string | symbol,
  prebuilt: Built | undefined,
  replacement: Replacement = () => undefined
): { lines: string[]; threw: boolean } {
  const original = describeMember(holder, key)
  define(holder, key, {
    value: replacement,
    writable: true,
    configurable: true,
    enumerable: original?.enumerable ?? false
  })
  try {
    const built = prebuilt ?? build()
    write(built.logger)
    return { lines: built.lines, threw: false }
  } catch {
    return { lines: [], threw: true }
  } finally {
    if (original === undefined) remove(holder, key)
    else define(holder, key, original)
  }
}

/** What `holder[key]` is replaced by in a case: an iterator step that is always done, or a method that answers nothing. */
function replacementFor(key: string | symbol, kind: 'empty' | 'identity'): Replacement {
  if (key === 'next') return () => ({ done: true, value: undefined })
  if (kind === 'identity') {
    return function (this: unknown): unknown {
      return String(this)
    }
  }
  return () => undefined
}

/** One case for each member of the table, replaced by each kind of answer. */
const MEMBERS = GUARDED_BUILTINS.flatMap(([holder, members], entry) =>
  members.flatMap((member) =>
    (['empty', 'identity'] as const).map(
      (kind) => [`${entry}:${String(member)} (${kind})`, holder, member, kind] as const
    )
  )
)

describe('a built-in replaced after the logger is imported', () => {
  // Built in a hook, not in the describe body: a throw here then fails the cases of this block
  // instead of the loading of the whole file.
  let baseline: Built
  beforeAll(() => {
    baseline = build()
    write(baseline.logger)
  })

  /**
   * Given any built-in member the redaction of a record reads, replaced by one that answers nothing or
   * by one that returns the text it was given
   * When a logger built before it, and a logger built inside it, write the record of secrets
   * Then no secret is written: the record is dropped, or the logger is not built
   */
  it.each(MEMBERS)('%s writes no secret and no record', (_name, holder, member, kind) => {
    for (const prebuilt of [build(), undefined]) {
      const { lines } = writtenWith(holder, member, prebuilt, replacementFor(member, kind))

      expect(lines.join('\n')).not.toMatch(LEAK)
      expect(lines).toHaveLength(0)
    }
  })

  /**
   * Given a built-in that this library no longer reads (the `matchAll` of a pattern, the `replaceAll` of
   * a string), replaced by one that answers nothing
   * When a logger built before it, and a logger built inside it, write the record of secrets
   * Then the lines are the baseline's, since nothing the redaction decides with was touched
   */
  it.each([
    ['RegExp.prototype[Symbol.matchAll]', RegExp.prototype, Symbol.matchAll],
    ['String.prototype.replaceAll', String.prototype, 'replaceAll']
  ] as const)('%s is not read, so the record is written and hidden', (_name, holder, key) => {
    for (const prebuilt of [build(), undefined]) {
      const { lines, threw } = writtenWith(holder, key, prebuilt, function* () {})

      expect(threw).toBe(false)
      expect(lines.join('\n')).not.toMatch(LEAK)
      expect(lines).toHaveLength(baseline.lines.length)
    }
  })

  /**
   * Given a member of the table put back as the very function it was
   * When a logger built before it, and a logger built inside it, write the record of secrets
   * Then nothing is dropped: only a replacement is refused
   */
  it('drops nothing for a member that is assigned the function it already was', () => {
    for (const prebuilt of [build(), undefined]) {
      const { lines, threw } = writtenWith(
        Array.prototype,
        'map',
        prebuilt,
        Array.prototype.map as Replacement
      )

      expect(threw).toBe(false)
      expect(lines).toHaveLength(baseline.lines.length)
      expect(lines.join('\n')).not.toMatch(LEAK)
    }
  })

  /**
   * Given built-ins a host replaces by design (a wrapped `then`, fake timers and a fake `Date`)
   * When a logger built before them, and one built inside them, write the record of secrets
   * Then nothing is dropped: they are not read by the redaction
   */
  it('drops nothing while a host wraps Promise.then or fakes Date and the timers', () => {
    const wrapped = Promise.prototype.then
    const clock = Date.now
    const timer = globalThis.setTimeout
    for (const prebuilt of [build(), undefined]) {
      const { lines, threw } = writtenWith(
        Promise.prototype,
        'then',
        prebuilt,
        function (this: unknown, ...args: unknown[]) {
          return Reflect.apply(wrapped, this, args)
        }
      )
      const faked = writtenWith(Date, 'now', undefined, () => 0)
      const timed = writtenWith(
        globalThis,
        'setTimeout',
        undefined,
        timer as unknown as Replacement
      )

      expect(threw).toBe(false)
      expect(lines).toHaveLength(baseline.lines.length)
      expect(faked.lines).toHaveLength(baseline.lines.length)
      expect(timed.lines).toHaveLength(baseline.lines.length)
    }
    expect(Date.now).toBe(clock)
  })

  /**
   * Given options resolved while the built-ins were intact (a derived backend skips `resolveOptions`)
   * When a built-in is replaced and the factory builds a logger from them
   * Then the factory refuses, since a logger built then would carry the answer for good
   */
  it('refuses to build from resolved options while a built-in is replaced', () => {
    const resolved = resolveOptions({ service: { name: 'app', version: '1.0.0' } })
    const health = new DestinationHealth()
    const context = new LogContextService()
    const sink = { name: 'sink', write: () => undefined }
    const original = describeMember(Set.prototype, 'has') as PropertyDescriptor
    define(Set.prototype, 'has', { ...original, value: () => undefined })
    try {
      expect(() => buildPinoInstance(resolved, context, [sink as never], health)).toThrow(
        'LOGGER_BUILTINS_REPLACED'
      )
    } finally {
      define(Set.prototype, 'has', original)
    }
  })

  /**
   * Given `Object.assign`, or `Function.prototype.call`, which Pino itself calls to build a record,
   * replaced by one that answers nothing, around a logger built before it
   * When a record is written
   * Then the log call does not throw into the host: the record is dropped
   */
  it.each([
    ['Object.assign', Object, 'assign'],
    ['Function.prototype.call', Function.prototype, 'call']
  ] as const)('drops the record without throwing when %s is replaced', (_name, holder, key) => {
    const prebuilt = build()

    const { lines, threw } = writtenWith(holder, key, prebuilt)

    expect(threw).toBe(false)
    expect(lines).toHaveLength(0)
  })

  it('has secrets in the record to hide, which the baseline hides', () => {
    expect(pinoBuiltinsIntact()).toBe(true)
    expect(baseline.lines.length).toBeGreaterThan(1)
    expect(baseline.lines.join('\n')).not.toMatch(LEAK)
  })
})

/**
 * Given a URL path with a credential in it, and a built-in the scan of the path reads that was replaced
 * When the path is scrubbed, normalized, and read for its credential segments, and a message is cleaned
 * Then the whole path, or text, is redacted, and nothing of it is returned
 */
describe('a URL path read while a built-in was replaced', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'
  const url = `/reset/${jwt}/done`

  function whileReplaced<T>(holder: object, key: string, read: () => T): T {
    const original = describeMember(holder, key) as PropertyDescriptor
    define(holder, key, { ...original, value: () => false })
    try {
      return read()
    } finally {
      define(holder, key, original)
    }
  }

  it('reads the path as it is while nothing is replaced', () => {
    expect(scrubSecretSegments(url)).toBe('/reset/:redacted/done')
    expect(normalizeUrl(url)).toBe('/reset/:redacted/done')
    expect(secretPathSegments(url)).toEqual([jwt])
    expect(withoutRequestSecrets(`GET ${url}`, [], url)).toBe('GET /reset/:redacted/done')
  })

  it('redacts the whole path when RegExp.prototype.test says nothing is a credential', () => {
    const read = (): string[] => [
      scrubSecretSegments(url),
      normalizeUrl(url),
      withoutRequestSecrets(`GET ${url}`, [], url)
    ]

    const results = whileReplaced(RegExp.prototype, 'test', read)

    expect(results.join('\n')).not.toContain(jwt)
    expect(results.slice(0, 2)).toEqual(['/:redacted', '/:redacted'])
    // What is to be cut out of a text is the whole path, since no segment of it is trusted.
    expect(whileReplaced(RegExp.prototype, 'test', () => secretPathSegments(url))).toEqual([url])
  })

  it('redacts the whole path when the pattern of the host would be skipped', () => {
    const results = whileReplaced(Array.prototype, 'some', () => [
      scrubSecretSegments(url, [/reset/]),
      withoutRequestSecrets(`token ${jwt}`, [/./], url)
    ])

    expect(results.join('\n')).not.toContain(jwt)
  })
})

/**
 * Given a global pattern, a text and a pattern that can match nothing
 * When every match is read
 * Then they come in order, the position is left at the start, and an empty match ends the walk
 */
describe('allMatches', () => {
  it('reads every match in order and leaves the position at the start', () => {
    const pattern = /[a-z]+/g

    const found = allMatches(pattern, 'ab.cd')

    expect(found.map((match) => match[0])).toEqual(['ab', 'cd'])
    expect(pattern.lastIndex).toBe(0)
  })

  it('stops at an empty match instead of walking forever', () => {
    expect(allMatches(/x*/g, 'ab')).toEqual([])
  })
})

/**
 * Given a plain search that occurs several times, once and not at all
 * When it is replaced
 * Then every occurrence is replaced, a `$` in the replacement stays as written, and an empty search changes nothing
 */
describe('replaceAllText', () => {
  it('replaces every occurrence of a plain search', () => {
    expect(replaceAllText('a_b_c', '_', '.')).toBe('a.b.c')
    expect(replaceAllText('abc', 'b', '$&')).toBe('a$&c')
    expect(replaceAllText('abc', 'x', '.')).toBe('abc')
  })

  it('leaves the text alone for an empty search', () => {
    expect(replaceAllText('abc', '', '.')).toBe('abc')
  })
})

/**
 * Given a set made by `capturedSet`, and `Set.prototype.has` and `add` replaced afterwards
 * When the set is read and added to
 * Then its own `has` and `add` answer as the real ones did, so a call on it does not read the prototype
 */
describe('capturedSet', () => {
  it('answers through its own has and add, not through Set.prototype', () => {
    const set = capturedSet<string>(['a'])
    expect(Object.hasOwn(set, 'has')).toBe(true)
    expect(Object.hasOwn(set, 'add')).toBe(true)
    const hasOriginal = describeMember(Set.prototype, 'has') as PropertyDescriptor
    const addOriginal = describeMember(Set.prototype, 'add') as PropertyDescriptor
    define(Set.prototype, 'has', { ...hasOriginal, value: () => false })
    define(Set.prototype, 'add', { ...addOriginal, value: () => undefined })
    try {
      set.add('b')
      expect([set.has('a'), set.has('b'), set.has('c')]).toEqual([true, true, false])
    } finally {
      define(Set.prototype, 'has', hasOriginal)
      define(Set.prototype, 'add', addOriginal)
    }
  })
})

/**
 * Given a built-in the options are read with, replaced
 * When options are resolved
 * Then resolving refuses with the named error, before anything is read
 */
describe('resolveOptions while a built-in is replaced', () => {
  it('refuses with LOGGER_BUILTINS_REPLACED', () => {
    const original = describeMember(Set.prototype, 'has') as PropertyDescriptor
    define(Set.prototype, 'has', { ...original, value: () => undefined })
    try {
      expect(() => resolveOptions({ service: { name: 'app', version: '1.0.0' } })).toThrow(
        'LOGGER_BUILTINS_REPLACED'
      )
    } finally {
      define(Set.prototype, 'has', original)
    }
  })
})

/** The table as it has to stand: each holder by name, with its members. */
const EXPECTED_TABLE = [
  ['Array', ['from', 'isArray']],
  ['ArrayBuffer', ['isView']],
  ['Buffer', ['byteLength', 'from']],
  ['Buffer.prototype', ['readUInt8', 'subarray']],
  [
    'Array.prototype',
    ['at', 'filter', 'flatMap', 'forEach', 'join', 'map', 'push', 'reduce', 'shift', 'some', 'sort']
  ],
  ['Array.prototype', [Symbol.iterator]],
  ['String', ['fromCodePoint']],
  [
    'String.prototype',
    ['includes', 'indexOf', 'lastIndexOf', 'normalize', 'replace', 'search', 'slice', 'split']
  ],
  [
    'String.prototype',
    ['charCodeAt', 'startsWith', 'toLowerCase', Symbol.iterator, Symbol.replace]
  ],
  ['Map.prototype', ['clear', 'get', 'has', 'set', Symbol.iterator]],
  ['Set.prototype', ['add', 'delete', 'has', 'values', Symbol.iterator]],
  ['RegExp.prototype', ['exec', 'test', Symbol.replace]],
  [
    'Object',
    ['assign', 'create', 'defineProperty', 'entries', 'fromEntries', 'getOwnPropertyDescriptor']
  ],
  ['Function.prototype', ['call']],
  [
    'Object',
    ['getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getPrototypeOf', 'hasOwn', 'keys']
  ],
  [
    'Reflect',
    ['defineProperty', 'deleteProperty', 'get', 'getOwnPropertyDescriptor', 'ownKeys', 'set']
  ],
  ['Math', ['max', 'min']],
  ['Number', ['isInteger']],
  ['JSON', ['stringify']],
  ['array iterator', ['next']],
  ['string iterator', ['next']],
  ['map iterator', ['next']],
  ['set iterator', ['next']],
  ['match iterator', ['next']]
]

describe('the list of guarded built-ins', () => {
  const nextHolder = (iterator: unknown): object => Object.getPrototypeOf(iterator) as object
  // Named by identity: two prototypes with no own enumerable keys compare as equal.
  const HOLDERS = new Map<object, string>([
    [Array, 'Array'],
    [ArrayBuffer, 'ArrayBuffer'],
    [Buffer, 'Buffer'],
    [Buffer.prototype, 'Buffer.prototype'],
    [Array.prototype, 'Array.prototype'],
    [String, 'String'],
    [String.prototype, 'String.prototype'],
    [Map.prototype, 'Map.prototype'],
    [Set.prototype, 'Set.prototype'],
    [RegExp.prototype, 'RegExp.prototype'],
    [Object, 'Object'],
    [Function.prototype, 'Function.prototype'],
    [Reflect, 'Reflect'],
    [Math, 'Math'],
    [Number, 'Number'],
    [JSON, 'JSON'],
    [nextHolder([][Symbol.iterator]()), 'array iterator'],
    [nextHolder(''[Symbol.iterator]()), 'string iterator'],
    [nextHolder(new Map()[Symbol.iterator]()), 'map iterator'],
    [nextHolder(new Set()[Symbol.iterator]()), 'set iterator'],
    [nextHolder(/(?:)/[Symbol.matchAll]('')), 'match iterator']
  ])

  /** The module evaluated again, inside the case that calls this. */
  function evaluated(): typeof import('./utils/captured-builtins.util') {
    let loaded: typeof import('./utils/captured-builtins.util') | undefined
    jest.isolateModules(() => {
      loaded = jest.requireActual<typeof import('./utils/captured-builtins.util')>(
        './utils/captured-builtins.util'
      )
    })
    return loaded as typeof import('./utils/captured-builtins.util')
  }

  // Stryker selects a case for a mutant of module-level code only if the case evaluates the module,
  // so the cases below load it themselves.

  /**
   * Given the table that the intactness check walks, and that the cases above are built from
   * When the module is evaluated inside the case and its table compared with the one written here
   * Then no holder and no member is missing, since a row that is gone takes its own cases with it
   */
  it('holds these members of these holders', () => {
    const table = evaluated().GUARDED_BUILTINS

    expect(table.map(([holder, members]) => [HOLDERS.get(holder), members])).toEqual(EXPECTED_TABLE)
  })

  /**
   * Given the module evaluated inside the case
   * When `Number.isInteger`, a guarded member, is replaced after it loaded, and then put back
   * Then the check answers that the built-ins are intact before and after, and not in between
   */
  it('reports a replaced Number.isInteger until it is put back', () => {
    const loaded = evaluated()
    const original = describeMember(Number, 'isInteger') as PropertyDescriptor
    const before = loaded.pinoBuiltinsIntact()
    define(Number, 'isInteger', { ...original, value: () => false })
    const during = loaded.pinoBuiltinsIntact()
    define(Number, 'isInteger', original)

    expect([before, during, loaded.pinoBuiltinsIntact()]).toEqual([true, false, true])
  })

  /** The module evaluated while each of these answers something else, all put back afterwards. */
  function evaluatedWhileReplaced(
    members: ReadonlyArray<readonly [object, string, unknown]>
  ): ReturnType<typeof evaluated> {
    const originals = members.map(
      ([holder, key]) => describeMember(holder, key) as PropertyDescriptor
    )
    try {
      for (const [at, [holder, key, value]] of members.entries()) {
        define(holder, key, { ...originals[at], value })
      }
      return evaluated()
    } finally {
      for (const [at, [holder, key]] of members.entries()) {
        define(holder, key, originals[at] as PropertyDescriptor)
      }
    }
  }

  /**
   * Given `String`, `Array.of`, `Array.prototype.map` and `flatMap` replaced before the module loads
   * When it is evaluated
   * Then the iterator holders are still the built-in ones, since the module calls none of the four to
   * build the table
   */
  it('finds the built-in iterator holders while these functions are replaced', () => {
    // A `String` that keeps what the module reads from it, and answers a map when it is called.
    const otherString = Object.assign(() => new Map(), {
      fromCodePoint: String.fromCodePoint,
      prototype: String.prototype
    })

    const loaded = evaluatedWhileReplaced([
      [globalThis, 'String', otherString],
      [Array, 'of', () => new Set()],
      [Array.prototype, 'map', () => []],
      [Array.prototype, 'flatMap', () => []]
    ])
    const holders = loaded.GUARDED_BUILTINS.slice(-5).map(([holder]) => HOLDERS.get(holder))

    expect(holders).toEqual(EXPECTED_TABLE.slice(-5).map(([name]) => name))
  })
})

describe('a guarded global replaced as a whole', () => {
  const GLOBALS = [
    'Array',
    'ArrayBuffer',
    'Buffer',
    'Function',
    'JSON',
    'Map',
    'Math',
    'Number',
    'Object',
    'Reflect',
    'RegExp',
    'Set',
    'String',
    'WeakMap',
    'WeakSet'
  ] as const

  /** A global that answers as the original does, through it: a subclass, or an object that inherits. */
  function standIn(original: unknown): Replacement {
    const stand =
      typeof original === 'function'
        ? class extends (original as new (...args: never[]) => object) {}
        : (Object.create(original as object) as object)
    return stand as unknown as Replacement
  }

  /** The module evaluated again inside the case, so a mutation run selects the case by coverage. */
  function evaluated(): typeof import('./utils/captured-builtins.util') {
    let loaded: typeof import('./utils/captured-builtins.util') | undefined
    jest.isolateModules(() => {
      loaded = jest.requireActual<typeof import('./utils/captured-builtins.util')>(
        './utils/captured-builtins.util'
      )
    })
    return loaded as typeof import('./utils/captured-builtins.util')
  }

  /**
   * Given a global whose members the table holds, replaced as a binding by a stand-in that answers
   * through the original, so that every member the table compares is still the one loaded
   * When the check runs before, during and after
   * Then it answers that the built-ins are intact before and after, and not in between
   */
  it.each(GLOBALS)('reports globalThis.%s replaced until it is put back', (name) => {
    const loaded = evaluated()
    const original = describeMember(globalThis, name) as PropertyDescriptor
    const before = loaded.pinoBuiltinsIntact()
    define(globalThis, name, { ...original, value: standIn(original.value) })
    const during = loaded.pinoBuiltinsIntact()
    define(globalThis, name, original)

    expect([before, during, loaded.pinoBuiltinsIntact()]).toEqual([true, false, true])
  })

  /**
   * Given the same stand-in for each global
   * When a logger built before it, and a logger built inside it, write the record of secrets
   * Then nothing is written: the record is dropped, or the logger is not built
   */
  it.each(GLOBALS)('drops the record while globalThis.%s is replaced', (name) => {
    for (const prebuilt of [build(), undefined]) {
      const { lines } = writtenWith(
        globalThis,
        name,
        prebuilt,
        standIn(Reflect.get(globalThis, name))
      )

      expect(lines.join('\n')).not.toMatch(LEAK)
      expect(lines).toHaveLength(0)
    }
  })

  /**
   * Given a constructor the redaction calls by name replaced by one that answers otherwise: a `Set` whose
   * `has` finds nothing, a `Map` whose `get` finds nothing, a `String` that returns the empty text
   * When a logger built before it, and a logger built inside it, write the record of secrets
   * Then nothing is written: the record is dropped, or the logger is not built
   */
  it.each([
    [
      'Set',
      class extends Set<unknown> {
        override has(): boolean {
          return false
        }
      }
    ],
    [
      'Map',
      class extends Map<unknown, unknown> {
        override get(): undefined {
          return undefined
        }
      }
    ],
    ['String', (): string => '']
  ] as const)('drops the record while %s answers otherwise', (name, replacement) => {
    for (const prebuilt of [build(), undefined]) {
      const { lines } = writtenWith(
        globalThis,
        name,
        prebuilt,
        replacement as unknown as Replacement
      )

      expect(lines.join('\n')).not.toMatch(LEAK)
      expect(lines).toHaveLength(0)
    }
  })

  /**
   * Given each global assigned the very binding it already holds
   * When the check runs
   * Then it answers intact: only a replacement is refused
   */
  it('reports nothing for a global assigned the binding it already was', () => {
    const loaded = evaluated()
    for (const name of GLOBALS) {
      const original = describeMember(globalThis, name) as PropertyDescriptor
      define(globalThis, name, { ...original })
    }

    expect(loaded.pinoBuiltinsIntact()).toBe(true)
  })
})
