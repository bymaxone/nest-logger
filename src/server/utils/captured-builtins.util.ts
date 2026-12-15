/**
 * The built-in methods the redaction and the routing of the logger decide with, captured when the module
 * loads.
 *
 * Layer: server/utils. A method a program replaces after the logger is imported (`Set.prototype.has`
 * that answers `undefined`, `String.prototype.toLowerCase`) would otherwise answer for the names to hide
 * and the destinations to write to; a call through the function captured here does not read the property.
 */
import { bareDescriptor } from './bare-descriptor.util'

const call = Function.prototype.call
const defineProperty = Object.defineProperty

/** `Set.prototype.has`, as it was when the module loaded. */
export const setHas = call.bind(Set.prototype.has) as (
  set: ReadonlySet<unknown>,
  value: unknown
) => boolean

/** `Set.prototype.add`, as it was when the module loaded. */
export const setAdd = call.bind(Set.prototype.add) as (
  set: Set<unknown>,
  value: unknown
) => Set<unknown>

/** `WeakMap.prototype.get`, as it was when the module loaded. */
export const weakMapGet = call.bind(WeakMap.prototype.get) as <K extends object, V>(
  map: WeakMap<K, V>,
  key: NoInfer<K>
) => V | undefined

/** `WeakMap.prototype.set`, as it was when the module loaded. */
export const weakMapSet = call.bind(WeakMap.prototype.set) as <K extends object, V>(
  map: WeakMap<K, V>,
  key: NoInfer<K>,
  value: NoInfer<V>
) => WeakMap<K, V>

/** `WeakMap.prototype.has`, as it was when the module loaded. */
export const weakMapHas = call.bind(WeakMap.prototype.has) as <K extends object>(
  map: WeakMap<K, unknown>,
  key: NoInfer<K>
) => boolean

/** `WeakMap.prototype.delete`, as it was when the module loaded. */
export const weakMapDelete = call.bind(WeakMap.prototype.delete) as <K extends object>(
  map: WeakMap<K, unknown>,
  key: NoInfer<K>
) => boolean

/** `WeakSet.prototype.add`, as it was when the module loaded. */
export const weakSetAdd = call.bind(WeakSet.prototype.add) as <T extends object>(
  set: WeakSet<T>,
  value: NoInfer<T>
) => WeakSet<T>

/** `WeakSet.prototype.has`, as it was when the module loaded. */
export const weakSetHas = call.bind(WeakSet.prototype.has) as <T extends object>(
  set: WeakSet<T>,
  value: NoInfer<T>
) => boolean

/** `Object.prototype.propertyIsEnumerable`, as it was when the module loaded. */
export const isEnumerable = call.bind(Object.prototype.propertyIsEnumerable) as (
  value: object,
  key: PropertyKey
) => boolean

/** `JSON.stringify`, as it was when the module loaded; it does not read its receiver. */
export const stringify: typeof JSON.stringify = JSON.stringify

/** `String.prototype.toLowerCase`, as it was when the module loaded. */
export const lowerCase = call.bind(String.prototype.toLowerCase) as (text: string) => string

const indexOfText = call.bind(String.prototype.indexOf) as (
  text: string,
  search: string,
  from: number
) => number
const sliceText = call.bind(String.prototype.slice) as (
  text: string,
  from: number,
  to?: number
) => string

/**
 * Replaces every occurrence of a plain `search` in `text` with `replacement`, read as it is (no `$`
 * pattern). `String.prototype.replaceAll` asks a string pattern for `Symbol.replace` on
 * `String.prototype`, so one planted there after the load would change what the fold reads.
 *
 * @param text - The text to read.
 * @param search - What to replace; an empty one replaces nothing.
 * @param replacement - What takes its place.
 * @returns The text with every occurrence replaced.
 */
export function replaceAllText(text: string, search: string, replacement: string): string {
  if (search === '') return text
  let result = ''
  let from = 0
  for (let at = indexOfText(text, search, 0); at !== -1; at = indexOfText(text, search, from)) {
    result += sliceText(text, from, at) + replacement
    from = at + search.length
  }
  return result + sliceText(text, from)
}

/** `String.prototype.normalize`, as it was when the module loaded. */
export const normalizeText = call.bind(String.prototype.normalize) as (
  text: string,
  form: 'NFKD'
) => string

const regExpExec = call.bind(RegExp.prototype.exec) as (
  pattern: RegExp,
  text: string
) => RegExpExecArray | null
const regExpReplace = call.bind(RegExp.prototype[Symbol.replace]) as (
  pattern: RegExp,
  text: string,
  replacement: string | ((match: string) => string)
) => string

/**
 * Whether `pattern` matches in `text`, by the `exec` captured at load: `RegExp.prototype.test` reads
 * `exec` from the pattern, and one replaced after the load would answer for the names to hide.
 *
 * @param pattern - The pattern to look for.
 * @param text - What it is matched against.
 * @returns `true` when it matches.
 */
export function matchesPattern(pattern: RegExp, text: string): boolean {
  return regExpExec(pattern, text) !== null
}

/**
 * Every match of a global `pattern` in `text`, by the `exec` captured at load: `String.prototype.matchAll`
 * reads `Symbol.matchAll` from the pattern's prototype, and one replaced after the load would yield no
 * match for the names to hide. A match that is empty ends the walk.
 *
 * @param pattern - A global pattern.
 * @param text - What it is matched against.
 * @returns The matches in order.
 */
export function allMatches(pattern: RegExp, text: string): RegExpExecArray[] {
  const found: RegExpExecArray[] = []
  pattern.lastIndex = 0
  for (let match = regExpExec(pattern, text); match !== null; match = regExpExec(pattern, text)) {
    if (match[0] === '') break
    found[found.length] = match
  }
  pattern.lastIndex = 0
  return found
}

/**
 * A global pattern that replaces by the `exec` captured at load: `String.prototype.replace` reads the
 * replacing method from the pattern's prototype, and that method reads `exec` from the pattern. The
 * pattern gets its own `exec`, and the text is replaced through the replacing method captured at load.
 *
 * @param pattern - A global pattern.
 * @returns A function that replaces every match in a text with a string, or with what a function
 * makes of the match.
 */
export function replacer(
  pattern: RegExp
): (text: string, replacement: string | ((match: string) => string)) => string {
  defineProperty(
    pattern,
    'exec',
    bareDescriptor({ value: (text: string) => regExpExec(pattern, text) })
  )
  return (text, replacement) => regExpReplace(pattern, text, replacement)
}

/**
 * A set whose `has` and `add` are its own, bound to the methods captured at load, so a call on the set
 * does not read `Set.prototype`. The values go in through the captured `add`, which the `Set`
 * constructor would read from the prototype.
 *
 * @param values - What the set starts with.
 * @returns The set.
 */
export function capturedSet<T>(values: Iterable<T> = []): Set<T> {
  // An array is walked by index: a `for...of` reads `Array.prototype[Symbol.iterator]`, which a program may replace.
  const set = new Set<T>()
  const has = (value: T): boolean => setHas(set, value)
  const add = (value: T): Set<T> => {
    setAdd(set as Set<unknown>, value)
    return set
  }
  defineProperty(set, 'has', bareDescriptor({ value: has }))
  defineProperty(set, 'add', bareDescriptor({ value: add }))
  if (Array.isArray(values)) for (let at = 0; at < values.length; at++) add(values[at] as T)
  else for (const value of values) add(value)
  return set
}

type Member = string | symbol

/** The prototype of an iterator, which holds the `next` a spread or a `for...of` calls on each step. */
function nextOf(iterator: unknown): object {
  return Object.getPrototypeOf(iterator) as object
}

const guardedHolders: object[] = []

/**
 * Every built-in the redaction of a record reads, by holder and member: the files that decide what to
 * hide (`fold-key`, `normalize-url`, `matches-exclude-path`, `sanitize-error`, the redaction of names and error text, the size bounds, the name paths of
 * `pino-factory`) call these, and Pino and the code that hides a message in an error stack call the
 * rest. A spec scans those files and fails for a built-in member a call reaches that is not here.
 */
export const GUARDED_BUILTINS: ReadonlyArray<readonly [object, ReadonlyArray<Member>]> = [
  [Array, ['from', 'isArray']],
  [ArrayBuffer, ['isView']],
  [Buffer, ['byteLength', 'from']],
  [Buffer.prototype, ['toString']],
  [
    Array.prototype,
    ['at', 'filter', 'flatMap', 'forEach', 'join', 'map', 'push', 'reduce', 'shift', 'some', 'sort']
  ],
  [Array.prototype, [Symbol.iterator]],
  [String, ['fromCodePoint']],
  [
    String.prototype,
    ['includes', 'indexOf', 'lastIndexOf', 'normalize', 'replace', 'search', 'slice', 'split']
  ],
  [String.prototype, ['charCodeAt', 'startsWith', 'toLowerCase', Symbol.iterator, Symbol.replace]],
  [Map.prototype, ['clear', 'get', 'has', 'set', Symbol.iterator]],
  [Set.prototype, ['add', 'delete', 'has', 'values', Symbol.iterator]],
  [RegExp.prototype, ['exec', 'test', Symbol.replace]],
  [
    Object,
    ['assign', 'create', 'defineProperty', 'entries', 'fromEntries', 'getOwnPropertyDescriptor']
  ],
  [Function.prototype, ['call']],
  [
    Object,
    ['getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getPrototypeOf', 'hasOwn', 'keys']
  ],
  [
    Reflect,
    ['defineProperty', 'deleteProperty', 'get', 'getOwnPropertyDescriptor', 'ownKeys', 'set']
  ],
  [Math, ['floor', 'max', 'min']],
  [Number, ['isInteger']],
  [JSON, ['stringify']],
  [nextOf(guardedHolders[Symbol.iterator]()), ['next']],
  [nextOf((typeof nextOf)[Symbol.iterator]()), ['next']],
  [nextOf(new Map()[Symbol.iterator]()), ['next']],
  [nextOf(new Set()[Symbol.iterator]()), ['next']],
  [nextOf(/(?:)/[Symbol.matchAll](typeof nextOf)), ['next']]
]

const guardedMembers: Member[] = []
const guardedValues: unknown[] = []
for (let at = 0; at < GUARDED_BUILTINS.length; at++) {
  const entry = GUARDED_BUILTINS[at] as readonly [object, ReadonlyArray<Member>]
  for (let member = 0; member !== entry[1].length; member++) {
    const name = entry[1][member] as Member
    guardedHolders[guardedHolders.length] = entry[0]
    guardedMembers[guardedMembers.length] = name
    guardedValues[guardedValues.length] = (entry[0] as Record<Member, unknown>)[name]
  }
}

/**
 * The globals that hold the members of {@link GUARDED_BUILTINS}, or whose prototypes do, and the
 * collections the redaction creates while it runs (`WeakMap`, `WeakSet`), by name. The code reads
 * them by name when it runs, so a program that replaces one as a whole (`globalThis.Reflect`,
 * `globalThis.Set`) would be read in its place while every member the table compares stays as loaded.
 * Each is read by name rather than through a list of names: a keyed read of the global object cost
 * about 0.4 µs a check, and a named read cost too little to measure.
 */
const scope = globalThis
const loaded = {
  Array: scope.Array,
  ArrayBuffer: scope.ArrayBuffer,
  Buffer: scope.Buffer,
  Function: scope.Function,
  JSON: scope.JSON,
  Map: scope.Map,
  Math: scope.Math,
  Number: scope.Number,
  Object: scope.Object,
  Reflect: scope.Reflect,
  RegExp: scope.RegExp,
  Set: scope.Set,
  String: scope.String,
  WeakMap: scope.WeakMap,
  WeakSet: scope.WeakSet
}

/** Whether each of those globals is still bound to the value it held when the module loaded. */
function globalsIntact(): boolean {
  return (
    scope.Array === loaded.Array &&
    scope.ArrayBuffer === loaded.ArrayBuffer &&
    scope.Buffer === loaded.Buffer &&
    scope.Function === loaded.Function &&
    scope.JSON === loaded.JSON &&
    scope.Map === loaded.Map &&
    scope.Math === loaded.Math &&
    scope.Number === loaded.Number &&
    scope.Object === loaded.Object &&
    scope.Reflect === loaded.Reflect &&
    scope.RegExp === loaded.RegExp &&
    scope.Set === loaded.Set &&
    scope.String === loaded.String &&
    scope.WeakMap === loaded.WeakMap &&
    scope.WeakSet === loaded.WeakSet
  )
}

/**
 * Whether every built-in member of {@link GUARDED_BUILTINS}, and every global that holds one, is the one
 * the module loaded with. A method the logger cannot capture, because Pino or the language reads it
 * (`Array.prototype.shift`, the `next` of a string iterator), would answer for the names to hide: one
 * that was replaced makes a record be dropped, whole, and a URL path be redacted whole.
 *
 * @returns `false` when any of them was replaced after the module loaded.
 */
export function pinoBuiltinsIntact(): boolean {
  if (!globalsIntact()) return false
  for (let at = 0; at < guardedHolders.length; at++) {
    if (
      (guardedHolders[at] as Record<Member, unknown>)[guardedMembers[at] as Member] !==
      guardedValues[at]
    ) {
      return false
    }
  }
  return true
}
