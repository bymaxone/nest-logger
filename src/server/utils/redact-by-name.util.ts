/**
 * Name-based recursive redaction.
 *
 * Layer: server/utils — the engine behind the library's DEFAULT PII protection.
 * It walks a log record once and censors every value whose KEY NAME is in the
 * sensitive set, to a bounded depth (see {@link REDACT_MAX_TRAVERSAL_DEPTH}).
 *
 * Why this replaced path matching. The previous default compiled 140
 * `pino.redact` paths, 108 of them multi-level wildcards (`*.password`,
 * `*.*.password`, …), and the cost grew with the PATH COUNT, not with the payload:
 * measured at ~107 µs per entry (≈9.3 k logs/s) against ~0.9 µs with redaction
 * off. A single traversal is O(nodes) — the same order Pino's serializer already
 * pays. The shipped configuration measures 462 k logs/s against 9.3 k, for
 * byte-identical output on every payload the old paths covered.
 *
 * It is also STRICTLY SAFER than the paths it replaces:
 *   - depth 100 instead of four, and past it the value is DROPPED rather than
 *     passed through, so the ceiling cannot become a leak the way the old one
 *     was (anything below the wildcard list's fourth level was emitted in clear);
 *   - a sensitive key is caught wherever it appears, so a headers bag logged as
 *     `{ headers: { authorization } }` is covered, not only the exact
 *     `req.headers.authorization` shape the absolute paths pinned.
 *
 * Three value kinds need special handling, and getting any of them wrong is a
 * leak rather than a cosmetic issue:
 *   - `Error` — copied through its prototype and descriptors, so it stays an
 *     `Error` (Pino's `err` serializer keys off the instance, and `message` /
 *     `stack` are own but NON-enumerable). Skipping errors entirely left an
 *     error under any key WITHOUT a serializer serializing its own enumerable
 *     properties in clear.
 *   - anything carrying `toJSON` (`Date`, `Decimal`, Luxon, Prisma types) — the
 *     method decides the serialized form, so the walk inspects its OUTPUT unless it holds the
 *     value back (see `walkToJsonOutput`).
 *     Skipping these let a `toJSON` SYNTHESIZE a secret straight past both hooks.
 *   - `ArrayBuffer` views (`Buffer`, typed arrays) — indexed byte containers,
 *     returned untouched.
 *
 * What a formatter cannot reach: bindings. Pino pre-serializes them into the instance's
 * `chindings` fragment, so `PinoLoggerService.child()` applies this redactor itself, and so
 * does `guardChildBindings` under the `'names'` strategy.
 *
 * Contract: SNAPSHOT and NEVER-THROW. Nothing the caller passed is mutated; the
 * result is a fresh structure built from values read exactly ONCE. That is a
 * deliberate trade against an earlier copy-on-write design which returned a
 * clean subtree by reference: doing so left every accessor in it to be evaluated
 * a SECOND time by `JSON.stringify`, and a stateful getter (or `toJSON`) can
 * answer clean to the walk and `{ password }` to the serializer. Inspection
 * cannot close that window — only reading once and pinning the result can. It
 * costs ~26 % of the entry throughput, measured, and the walk is still ~36x
 * faster than the path expansion it replaced.
 *
 * Any internal failure — a throwing getter, a hostile proxy, a value the walk
 * cannot READ — degrades the whole record to a marked, secret-free envelope rather
 * than crashing the request that produced it. Writing the censor is not among those
 * failures: every copy is built so the write cannot fail, which is why a frozen
 * error keeps its fields instead of costing the record.
 *
 * @see {@link createNameRedactor}
 */
import { cutIfText } from './bounded-text.util'
import { capturedSet, setAdd, setHas, weakSetAdd, weakSetHas } from './captured-builtins.util'
import { censorRawHeaders } from './censor-raw-headers.util'
import {
  censorAnyName,
  errorTextField,
  headerMessage,
  isCensored,
  messageCensor,
  readField,
  rulesBelow,
  rulesForOutput
} from './error-text-exemption.util'
import { foldedNames, foldName, matchesKey } from './fold-key.util'
import { isError } from './is-error.util'
import { ALL_OWN_FIELDS, withBinaryAsSize, type OwnFieldPolicy } from './own-field-policy.util'
import { cloneError } from './redact-error-clone.util'
import { addErrorParts, defineOwn, type ErrorPartsHost } from './redact-error-parts.util'
import { keysToRead, noteUnread, unreadBelow, writeHeldError } from './redact-held-error.util'
import type { PathHold } from './redact-path-state.util'
import { resolveToJson, type ResolvedToJson } from './resolve-to-json.util'
import { OMIT_OWN_FIELD, ownFieldForLog, sanitizeError } from './sanitize-error.util'
import { RESERVED_LOG_KEYS } from '../../shared/constants/reserved-log-keys.constants'

/** The keys of a message that hold headers as a flat `[name, value, ...]` array. */
const RAW_HEADER_KEYS: ReadonlySet<string> = capturedSet(['rawheaders', 'rawtrailers'])

/**
 * The walked value of a field, with the value beside each sensitive name censored when the field is a
 * flat header array. The array is walked first, so an object or a nested array inside it keeps the
 * guards every other value has.
 */
function censorHeaderArray(key: string, walked: unknown, rules: RedactRules): unknown {
  return matchesKey(RAW_HEADER_KEYS, key) && Array.isArray(walked)
    ? censorRawHeaders(walked, rules.headerNames, rules.censor)
    : walked
}

/**
 * Traversal ceiling. Not a redaction ceiling in any realistic sense — real log
 * payloads are single-digit-deep, and the value it replaced was FOUR — but an
 * unbounded recursion over a pathological (or hostile) self-similar structure
 * would exhaust the call stack, and a logging concern must never crash its
 * caller. Past this depth a CONTAINER is dropped, NOT passed through: it is what
 * could hide an uninspected sensitive key, and failing closed is the only safe
 * direction for a redactor.
 *
 * A PRIMITIVE sitting exactly at the boundary is still emitted, and that is
 * deliberate rather than a gap in the ceiling: its key was compared against the
 * sensitive set by its parent — the last container the walk inspected — so it has
 * already been through the matcher. Dropping it would destroy legitimate leaf
 * data and buy no protection. The ceiling exists to bound RECURSION, and only a
 * container recurses.
 */
export const REDACT_MAX_TRAVERSAL_DEPTH = 100

/** Substituted for a value nested deeper than {@link REDACT_MAX_TRAVERSAL_DEPTH}. */
export const REDACT_DEPTH_EXCEEDED = '[REDACTION_DEPTH_EXCEEDED]'

/**
 * Containers one redaction call visits before it stops expanding. The walk expands an object once
 * per path that reaches it, so a graph that shares references grows as 2^depth in time and in
 * output; this bounds both. A call that reaches it fills every further container with
 * {@link REDACT_BUDGET_EXCEEDED}, keeps only the primitives beside them, and passes nothing through
 * unwalked. Measured, 200000 visits walk in about 100 to 150 ms.
 */
export const REDACT_MAX_VISITS = 200_000

/** Substituted for a container met after {@link REDACT_MAX_VISITS} containers were visited. */
export const REDACT_BUDGET_EXCEEDED = '[REDACTION_BUDGET_EXCEEDED]'

/**
 * Substituted for a reference already on the current traversal path.
 *
 * Matches the sentinel Pino's own stringifier emits for a cycle, so a circular
 * record serializes the same as it did before this engine existed. The ORIGINAL
 * reference is deliberately NOT returned in its place: a copied ancestor carries
 * censored values while the original still holds the raw ones, so handing the
 * original back would re-expose through the cycle exactly what was just redacted.
 */
export const REDACT_CIRCULAR = '[Circular]'

/**
 * Envelope substituted for a whole record whose traversal threw — a hostile
 * getter, a proxy that rejects reads, an exotic host object. Carries no data
 * from the record: if the record could not be walked, it could not be proven
 * safe.
 */
export interface RedactionFailedEnvelope {
  /** Always `true` — marks the record as unredactable. */
  _redactionFailed: true
  /** Reserved log key so aggregators can detect and alert on the condition. */
  _logKey: typeof RESERVED_LOG_KEYS.LOGGER_REDACTION_FAILED
}

/**
 * The rules that apply inside an `Error` when they differ from the rest of the walk.
 *
 * @param rules - The rules of the walk, without the counter of visits.
 * @param names - The names censored there, if they differ.
 * @param visits - The counter the walk shares.
 * @returns The rules inside an `Error`, or `undefined` when one set covers the walk.
 */
function rulesInside(
  rules: Omit<RedactRules, 'visits'>,
  names: ReadonlySet<string> | undefined,
  visits: RedactRules['visits']
): RedactRules | undefined {
  return names === undefined
    ? undefined
    : { ...rules, sensitive: names, visits, insideErrors: undefined }
}

/**
 * A configured redactor.
 *
 * @param value - The value to redact.
 * @param isRecordRoot - `true` when `value` is the ROOT of a log record — the
 *   object Pino iterates rather than serializes. A root must not honour a
 *   `toJSON` method, because doing so would replace the entire record with that
 *   method's return value; nested values and serializer outputs do reach
 *   `JSON.stringify` and keep it.
 */
export type Redactor = (value: unknown, isRecordRoot?: boolean) => unknown

/**
 * A {@link Redactor} that also takes the value of a message.
 *
 * @param inMessage - `true` when the value goes into the message of an entry: an `Error` in it is
 *   written without the `type`, `message`, stack and cause chain the walk adds, and one that cannot
 *   be read as `{}`.
 */
export type MessageRedactor = (
  value: unknown,
  isRecordRoot?: boolean,
  inMessage?: boolean
) => unknown

/** What the `err` serializer returned: its `message` and stack header are already censored. */
const errorOutputs = new WeakSet<object>()

/**
 * Mark the object the `err` serializer returned, so the walk of it leaves the header of its stack.
 *
 * @param output - What the serializer returned.
 * @returns The same value.
 */
export function markErrorOutput<T>(output: T): T {
  if (typeof output === 'object' && output !== null) weakSetAdd(errorOutputs, output)
  return output
}

/** What one walk needs besides the value. */
export interface RedactRules {
  /** Lower-cased field names whose values are censored. */
  readonly sensitive: ReadonlySet<string>
  /**
   * Lower-cased header names whose values a flat header array censors. The names the record is
   * protected by, which the walk holds itself only under the `'names'` strategy.
   */
  readonly headerNames: ReadonlySet<string>
  /** Replacement written in place of a sensitive value. */
  readonly censor: string
  /** Record-root keys that have a serializer: what sits under them is read as it is. */
  readonly serializedKeys: ReadonlySet<string>
  /** Whether an `Error` outside those keys is written as data; off, it stays an `Error`. */
  readonly errorsAsData: boolean
  /**
   * Whether the `message` of an object under `err` is left to the serializer of `err`,
   * which censors it in its output and knows the message the stack opens with. The `stack` stays
   * under the names. Off when the host serializes `err` itself.
   */
  readonly errorTextToSerializer: boolean
  /** Whether the serializer that made the one object these rules are given to censored its stack header; not below it. */
  readonly headerKept?: boolean | undefined
  /** Names not censored in the one object these rules are given to, and in none below it. */
  readonly exemptKeys?: ReadonlySet<string> | undefined
  /**
   * The rules that apply inside an `Error`, however it is written (as data, as what its `toJSON`
   * returns, or kept an instance), when they differ from the rest of the record: the names to
   * censor there, which the record outside does not have. Absent, one set of rules covers the
   * whole walk.
   */
  readonly insideErrors?: RedactRules | undefined
  /** The output of a held `Error`'s `toJSON`, or a cause or member of it: written as data. */
  readonly link?: 'output' | 'link' | undefined
  /** Below a part added to such a cause or member: {@link unreadBelow}. */
  readonly unread?: boolean | undefined
  /** Whether an accessor is left out without being run. */
  readonly dataOnly?: boolean
  /** Under `'paths'`, which values with a `toJSON` hold a field the paths name. */
  readonly pathHold?: PathHold | undefined
  /** Containers one call may visit before it stops expanding. */
  readonly maxVisits: number
  /** Which own fields of an `Error` are written. */
  readonly ownFields: OwnFieldPolicy
  /** Whether the text of an `Error` is left out: the walk is of a message. */
  readonly inMessage?: boolean
  /** Containers this call has visited, counted against {@link RedactRules.maxVisits}; `searched` is what the path searches read. */
  readonly visits: { count: number; searched: number }
}

/**
 * Copy-on-write walk of an array's elements. Split out of {@link walk} to keep
 * both bodies within the project's nesting limit.
 *
 * @param value - The array to inspect.
 * @param rules - The names to censor and the root keys that have a serializer.
 * @param depth - Depth of `value` itself; elements are one deeper.
 * @param ancestors - References on the current path (cycle guard).
 * @returns The array itself when no element changed, otherwise a copy.
 */
function walkArray(
  value: readonly unknown[],
  rules: RedactRules,
  depth: number,
  ancestors: Set<object>,
  inSerialized: boolean
): unknown[] {
  // Indexed by NUMBER, not iterated. `for...of` runs the array's
  // `Symbol.iterator`, which a caller can override — whereas `JSON.stringify`
  // reads `length` and numeric indices. An overridden iterator that never
  // returns `done` would hang the log call (the try/catch cannot catch a loop
  // that does not end), and one that yields values unrelated to the indices
  // would make the walk inspect something other than what the array holds.
  // Reading the way the serializer reads removes both. `length` is read once and
  // is a plain data property: `Array.isArray` guarantees a real array.
  const length = value.length
  // Not pre-sized with `new Array(length)`: the loop writes every index anyway,
  // so the size hint buys nothing — and it would create a HOLEY array, which V8
  // handles more slowly than the packed one that sequential writes produce.
  const copy: unknown[] = []
  for (let index = 0; index < length; index++) {
    // `Reflect` keeps the dynamic read/write off the object-injection sink list.
    Reflect.set(
      copy,
      index,
      walk(Reflect.get(value, index), rules, depth + 1, ancestors, true, inSerialized)
    )
  }
  return copy
}

/**
 * The rules an `Error` is walked under: its own when the redactor holds names for the inside of an
 * `Error`, and the rules of the walk otherwise. The `Error` is then walked whole under them,
 * whichever way it is written: as data, or as what its `toJSON` returns.
 *
 * @param rules - The rules of the walk.
 * @returns The rules to walk an `Error` under.
 */
function errorRules(rules: RedactRules): RedactRules {
  return rules.insideErrors ?? rules
}

/**
 * Recursive snapshotting walk. Every value is read exactly once and pinned into
 * a fresh structure, so the result is guaranteed to equal what was inspected.
 *
 * @param value - The value to inspect.
 * @param rules - The names to censor and the root keys that have a serializer.
 * @param depth - Current depth, against {@link REDACT_MAX_TRAVERSAL_DEPTH}.
 * @param ancestors - References on the current path (cycle guard).
 * @returns The value, or a redacted copy of it.
 */
function walk(
  value: unknown,
  rules: RedactRules,
  depth: number,
  ancestors: Set<object>,
  honorToJson: boolean,
  inSerialized = false
): unknown {
  // Callables are admitted, not skipped as primitives. `JSON.stringify` invokes a
  // callable `toJSON` on a FUNCTION object too — it applies that step before the
  // "callable serializes to undefined" rule — so
  // `Object.assign(() => {}, { toJSON: () => ({ accessToken }) })` emitted the
  // token with nothing having inspected it. A function WITHOUT `toJSON` is
  // returned untouched below, so it keeps being omitted from the output.
  if (value === null) {
    return value
  }
  // `typeof` is written inline rather than hoisted into a variable so TypeScript
  // narrows `value` from `unknown` for the rest of the function.
  if (typeof value !== 'object' && typeof value !== 'function') {
    // Under 'safe' the output is plain data, and `JSON.stringify` omits a symbol.
    return typeof value === 'symbol' && rules.ownFields.safe ? undefined : value
  }
  if (depth > REDACT_MAX_TRAVERSAL_DEPTH) {
    return REDACT_DEPTH_EXCEEDED
  }
  if (++rules.visits.count > rules.maxVisits) {
    return REDACT_BUDGET_EXCEEDED
  }
  if (setHas(ancestors, value)) {
    return REDACT_CIRCULAR
  }
  // An Error is the one value whose unreadable parts are isolated: it degrades on its own and
  // its siblings survive. See `walkError`.
  if (isError(value)) {
    return walkError(value, errorRules(rules), depth, ancestors, honorToJson, inSerialized)
  }
  return walkObject(value, rules, depth, ancestors, honorToJson, inSerialized)
}

/**
 * Walk an `Error`, degrading it alone when it cannot be read.
 *
 * `formatters.log` runs BEFORE the `err` serializer, so this walk is the first code to touch
 * a raw `Error`. An `Error` whose own keys, getters, `stack` or `toJSON` throw must degrade
 * on its own and leave the record's `logKey`, `userId` and metadata intact: the record-level
 * `LOGGER_REDACTION_FAILED` envelope is reserved for a hostile RECORD, whose siblings cannot
 * be vouched for, and an unreadable `Error` is not one, because its siblings were each read
 * and walked fine. So the node is replaced by `sanitizeError` of it, which never throws, copies no field it could
 * not read and marks what it lost, and THAT node goes through the walk again: a field the
 * sanitizer could still copy is censored by name like any other, and a field it could not
 * read is never copied. A hostile value that is not an `Error` is not isolated and still
 * fails the whole record.
 *
 * @param error - The error to walk.
 * @param rules - The names to censor and the root keys that have a serializer.
 * @param depth - Current depth, against {@link REDACT_MAX_TRAVERSAL_DEPTH}.
 * @param ancestors - References on the current path (cycle guard).
 * @param honorToJson - `false` only for the root of a log record.
 * @returns The redacted error, or the redacted sanitized node when it could not be read.
 */
function walkError(
  error: Error,
  rules: RedactRules,
  depth: number,
  ancestors: Set<object>,
  honorToJson: boolean,
  inSerialized: boolean
): unknown {
  try {
    return walkObject(error, rules, depth, ancestors, honorToJson, inSerialized)
  } catch {
    // The sanitized node carries the message and the stack, which a message is not given.
    if (rules.inMessage === true) return {}
    // The sanitized node replaces an `Error` that cannot be read: it never throws, copies no
    // field it could not read and marks what it lost. Under a serialized key the same node is
    // what the serializer receives.
    // The sanitized node is the same container as `error`, which `walk` already counted.
    rules.visits.count--
    return walk(
      sanitizeError(error, { ownFields: rules.ownFields }),
      rules,
      depth,
      ancestors,
      honorToJson,
      inSerialized
    )
  }
}

/**
 * The inspection of an object or callable that is not an `Error`, or an `Error` that reads
 * cleanly: the body of {@link walk} after its guards.
 *
 * `ArrayBuffer` views (`Buffer`, typed arrays, `DataView`) are indexed byte containers, and nobody
 * intends the bytes as log data: the output of a failed child process is the usual case. They are
 * written as their size, whatever `toJSON` a subclass defines, and before anything reads `toJSON`.
 * Pino's own path redaction cannot walk a `Buffer` at all.
 *
 * Under 'safe' the output is plain data, and `toJSON` is read once through the same operation
 * `JSON.stringify` uses, so a Proxy that answers differently to a descriptor read than to a get is
 * read the way the stringifier would read it.
 *
 * @param value - The value to inspect.
 * @param rules - The names to censor and the root keys that have a serializer.
 * @param depth - Current depth, against {@link REDACT_MAX_TRAVERSAL_DEPTH}.
 * @param ancestors - References on the current path (cycle guard).
 * @param honorToJson - `false` only for the root of a log record.
 * @returns The value, or a redacted copy of it.
 */
function walkObject(
  value: object,
  rules: RedactRules,
  depth: number,
  ancestors: Set<object>,
  honorToJson: boolean,
  inSerialized: boolean
): unknown {
  if (ArrayBuffer.isView(value)) {
    return withBinaryAsSize(value)
  }
  const resolved = resolveToJson(value, rules.ownFields.safe)
  if (resolved.hostile) return rules.censor

  setAdd(ancestors, value)
  try {
    return walkForm(value, resolved, rules, depth, ancestors, honorToJson, inSerialized)
  } finally {
    ancestors.delete(value)
  }
}

/**
 * Pick the form a value is written in: the output of its `toJSON`, a callable as it is, an array
 * walked by member, or an object snapshot into a copy.
 *
 * `toJSON` is checked BEFORE the array branch, because `JSON.stringify` gives the method
 * precedence over array serialization too: an `Array` subclass with a `toJSON()` that returns
 * `{ accessToken }` would otherwise be walked as an ordinary array (finding nothing) and then emit
 * the token in clear.
 *
 * A value with `toJSON` decides its own serialized form, so walking its own properties would
 * inspect something that never reaches the log, while skipping it entirely leaves whatever the
 * method SYNTHESIZES unredacted. Walk the method's output instead. `honorToJson` is false for
 * exactly one caller: the ROOT of a log record. Pino ITERATES that object and never calls `toJSON`
 * on it, so honouring the method there would replace the whole record with the method's return
 * value and discard `logKey`, `msg` and every other field. Nested values and serializer outputs DO
 * reach `JSON.stringify`, which honours `toJSON`, so they keep it.
 *
 * Under `errorOwnFields: 'safe'` the output is plain data, so nothing in it can run after the
 * redaction. An `Error` is written from its own fields and its `toJSON` is not called: a library's
 * (an HTTP client's, say) would carry the request it made. Any other `toJSON` is followed as
 * `walkToJsonOutput` decides.
 *
 * A callable with no `toJSON` is handed back as it is: walking it would replace it with a plain
 * object, and `JSON.stringify` omits a bare function rather than emitting `{}`. A callable whose
 * answer can change, a Proxy or one with a `toJSON` accessor, is not handed back: the stringifier
 * reads `toJSON` again after the redaction, and the second answer can be a hook the walk never saw.
 * Dropping it writes what `JSON.stringify` writes for a function with no hook.
 *
 * @param value - The value to inspect.
 * @param resolved - Its `toJSON`, when it has a callable one, and whether that can change.
 * @param rules - The names to censor and the root keys that have a serializer.
 * @param depth - Current depth, against {@link REDACT_MAX_TRAVERSAL_DEPTH}.
 * @param ancestors - References on the current path (cycle guard).
 * @param honorToJson - `false` only for the root of a log record.
 * @returns The value, or a redacted copy of it.
 */
function walkForm(
  value: object,
  resolved: ResolvedToJson,
  rules: RedactRules,
  depth: number,
  ancestors: Set<object>,
  honorToJson: boolean,
  inSerialized: boolean
): unknown {
  const plain = rules.ownFields.safe
  const toJson = honorToJson && !(plain && isError(value)) ? resolved.method : undefined
  if (toJson !== undefined) {
    return walkToJsonOutput(value, toJson, rules, depth, ancestors, inSerialized)
  }
  if (typeof value === 'function') {
    return plain || resolved.volatile ? undefined : value
  }
  if (Array.isArray(value)) {
    return walkArray(value, rules, depth, ancestors, inSerialized)
  }
  return walkProperties(value, rules, depth, ancestors, honorToJson, inSerialized)
}

/**
 * Walk what a value's `toJSON` returns.
 *
 * A `toJSON` can RENAME the field it exposes, carrying the value around the matcher:
 * `{ password, toJSON() { return { value: this.password } } }` emitted the secret under `value`,
 * because only the OUTPUT is walked and the source key `password` is never seen. So when the SOURCE
 * itself carries a sensitive own key, the method is not trusted to preserve it and the whole value
 * is censored: fail closed.
 *
 * The obvious alternative, calling `toJSON` against a sanitized copy, was rejected: it breaks every
 * method that reads an internal slot rather than an own property.
 * `Date.prototype.toJSON.call({ ...new Date() })` throws `toISOString is not a function`, and
 * `Decimal` / Luxon behave the same: that would trade a narrow leak for a crash on the COMMON case.
 *
 * `Object.keys` reads names only; no getter is invoked, so the source is not observed twice. That
 * check is shallow: under `'names'` a method that renames NESTED state (`this.inner.password`) is
 * not caught, the same as `{ renamed: obj.inner.password }` written by hand.
 *
 * Under `'paths'` the paths run on what is written here, so a rename would carry a value past them.
 * There `pathHold` searches the own properties: a held value is the censor, and a held `Error` is
 * written as {@link writeHeldError} decides.
 *
 * The INSPECTED result is what gets returned, always, never the original object. Returning the
 * original when the probe came back clean left `JSON.stringify` to call `toJSON()` a SECOND time
 * (with the property key, which this call does not pass), so a stateful or key-dependent method
 * could answer clean here and `{ password }` at serialization. The cost is that a clean `Date` /
 * `Decimal` is substituted by its serialized form rather than passed through by reference; the
 * JSON output is identical, and determinism is worth more than the reference.
 *
 * `depth + 1`: following the output is a recursive step like any other. Leaving the counter let a
 * chain of methods each returning a FRESH `toJSON`-bearing object recurse forever: nothing
 * repeats, so the ancestor set never matches and the ceiling was never reached. The stack
 * exhausted instead: contained by the root catch, but at the cost of the WHOLE record.
 *
 * @param value - The value whose `toJSON` is followed.
 * @param toJson - Its `toJSON`.
 * @param rules - The names to censor and the root keys that have a serializer.
 * @param depth - Current depth, against {@link REDACT_MAX_TRAVERSAL_DEPTH}.
 * @param ancestors - References on the current path (cycle guard).
 * @returns The censor, or what is written of the output.
 */
function walkToJsonOutput(
  value: object,
  toJson: () => unknown,
  rules: RedactRules,
  depth: number,
  ancestors: Set<object>,
  inSerialized: boolean
): unknown {
  if (Object.keys(value).some((key) => matchesKey(rules.sensitive, key))) {
    return rules.censor
  }
  const { pathHold } = rules
  if (pathHold?.holds(value, rules.visits) === true) {
    if (!isError(value)) return rules.censor
    const walkPart = (part: unknown, under: RedactRules, below: number): unknown =>
      walk(part, under, depth + below, ancestors, true, inSerialized)
    return writeHeldError(value, toJson, { ...rules, pathHold }, ancestors, walkPart, inSerialized)
  }
  const output = toJson.call(value)
  const under = rulesForOutput(rules, output)
  const walked = walk(output, under, depth + 1, ancestors, true, inSerialized)
  return noteUnread(walked, rules, value)
}

/**
 * Snapshot an object's own enumerable properties into a copy, censoring the sensitive ones and
 * walking the rest.
 *
 * No `toJSON` decides its form, and `JSON.stringify` writes `{}`. There is no fast path for an
 * empty key list: returning the original would reopen the very window the snapshot closes. A Proxy
 * can answer `[]` to `Object.keys` and expose an enumerable `password` when Pino serializes the
 * reference afterwards. An empty object costs one allocation; the alternative costs the guarantee.
 *
 * Every property is SNAPSHOT into a fresh object, even when nothing was censored. Returning a clean
 * subtree by reference was the allocation-free fast path, but it left any accessor in that subtree
 * to be evaluated a SECOND time by `JSON.stringify`, and a stateful getter can answer `{}` to the
 * walk and `{ password }` to the serializer. Reading each value once and pinning it as a data
 * property removes that window by construction, which no amount of inspection could.
 *
 * The copy is built from the values already read rather than by spreading `source`: a spread would
 * re-invoke every getter, reopening the same window. An Error is cloned through its prototype and
 * descriptors so it stays an Error; anything else becomes a plain object carrying the same own
 * enumerable properties, exactly what `JSON.stringify` would have emitted. Outside a serializer's
 * keys an `Error` is written as data: its own fields plus the head and chain, which are only ever
 * added.
 *
 * What a failed driver call quoted or was given is not written, whether the `Error` is written as
 * data or kept an instance: it can sit in the serializer's output as a field of the root `err` (a
 * driver error held by a wrapper), or be returned by a custom serializer. Under a serializer's key
 * the instance is the serializer's to read, so nothing is dropped there; a binary field is still
 * written as its size by the walk of the value. An own enumerable `name`, `message` or `stack` of
 * an `Error` is the same text as the part the walk would add, so it is cut the same way.
 *
 * @param value - The object to copy.
 * @param rules - The names to censor and the root keys that have a serializer.
 * @param depth - Current depth, against {@link REDACT_MAX_TRAVERSAL_DEPTH}.
 * @param ancestors - References on the current path (cycle guard).
 * @param honorToJson - `false` only for the root of a log record.
 * @returns The copy.
 */
function walkProperties(
  value: object,
  rules: RedactRules,
  depth: number,
  ancestors: Set<object>,
  honorToJson: boolean,
  inSerialized: boolean
): unknown {
  const source = value as Record<string, unknown>
  const keys = keysToRead(source, rules.dataOnly)
  const scrubbed = isError(value) && (rules.ownFields.safe || !!rules.link || !inSerialized)
  const asData = scrubbed && (rules.ownFields.safe || rules.errorsAsData)
  const { copy, stack } = startCopy(value, asData)
  const omitted = new Set<string>()
  const header = headerMessage(rules, source, keys, isError(value))
  for (const key of keys) {
    const read = readField(source, key, header)
    const current = scrubbed ? ownFieldForLog(source, key, read, rules.ownFields) : read
    // A `toJSON` that reads as a function only now is a hook the walk did not follow, which
    // `JSON.stringify` would run after the redaction.
    const hook = honorToJson && key === 'toJSON' && typeof current === 'function'
    if (current === OMIT_OWN_FIELD || hook) {
      // Neither copy carries the key: the clone starts with no enumerable key, the data form has none.
      setAdd(omitted, key)
      continue
    }
    // The clone's shadow already holds the `toJSON` slot, which would keep the key first. Deleting
    // a key the copy does not hold changes nothing.
    Reflect.deleteProperty(copy, key)
    defineOwn(
      copy,
      key,
      isCensored(rules, key, current)
        ? rules.censor
        : censorHeaderArray(
            key,
            walk(
              errorTextField(rules, key, current, scrubbed, header),
              rulesBelow(rules, key, current, honorToJson),
              depth + 1,
              ancestors,
              true,
              inSerialized || (!honorToJson && rules.serializedKeys.has(key))
            ),
            rules
          )
    )
  }
  if (asData && rules.inMessage !== true) {
    const host = errorPartsHost(rules, ancestors, inSerialized)
    addErrorParts(copy, value as Error, without(keys, omitted), host, depth, stack)
  }
  return copy
}

/**
 * The keys that were not omitted, in their order.
 *
 * @param keys - The own enumerable keys of the object.
 * @param omitted - The keys whose field is not written.
 * @returns The keys that are written.
 */
function without(keys: readonly string[], omitted: ReadonlySet<string>): string[] {
  return keys.filter((key) => !setHas(omitted, key))
}

type StartedCopy = { copy: Record<string, unknown>; stack: unknown }

/**
 * The object a snapshot starts from: a clone of an `Error`, so it stays one, unless it is written
 * as data; a fresh object otherwise. The clone is made even when discarded, because an `Error` it
 * cannot read must reach the fallback in `walkError`, which is the same node with or without the
 * data form. `stack` is the one the clone holds, for the data form to write.
 */
function startCopy(value: object, asData: boolean): StartedCopy {
  const clone = isError(value) ? cloneError(value) : undefined
  const kept: object = clone !== undefined && !asData ? clone : {}
  const copy = kept as Record<string, unknown>
  return { copy, stack: clone?.stack }
}

/** What the code that writes the parts of an `Error` needs from this walk. */
function errorPartsHost(
  rules: RedactRules,
  ancestors: Set<object>,
  inSerialized: boolean
): ErrorPartsHost {
  return {
    sensitive: rules.sensitive,
    censor: rules.censor,
    // What a serializer receives names the error `name`, as the error-like shape it reads does;
    // everything else keeps the `type` the written entries use.
    nameKey: inSerialized ? 'name' : 'type',
    censorName: (name) => censorAnyName(rules, name),
    walk: (value, depth) => walk(value, unreadBelow(rules), depth, ancestors, true, inSerialized),
    // Under 'safe' the cap does not read a list's `toJSON`: a list over the cap becomes a fresh array
    // and is never read for it, and a list within the cap is read once, by the walk.
    hasToJson: (value) => !rules.ownFields.safe && resolveToJson(value).method !== undefined
  }
}

/**
 * Build a redactor that censors every value whose key name is in `fieldNames`,
 * to {@link REDACT_MAX_TRAVERSAL_DEPTH}, in a single snapshotting traversal.
 *
 * Under `redactStrategy: 'paths'`, an `Error` anywhere in the record is converted with the default
 * names censored in its own fields and its cause chain at any depth; non-`Error` data is matched
 * only by the configured paths (`errorOnlyNames`).
 *
 * @param fieldNames - Sensitive field names, matched case-INSENSITIVELY so a
 *   header bag carrying `Authorization` is covered as well as `authorization`.
 *   Matching applies down to {@link REDACT_MAX_TRAVERSAL_DEPTH}; a container
 *   deeper than that is dropped rather than emitted, while a primitive leaf at
 *   the boundary is kept — its key was already matched one level up.
 * @param censor - Replacement written in place of a sensitive value.
 * @param serializedKeys - Record-root keys that have a serializer; given, an `Error` outside them
 *   is written as data.
 * @param maxVisits - Containers one call may visit; a seam for tests, which exercise the boundary
 *   with a small number. The package passes none.
 * @param ownFields - Which own fields of an `Error` written as data are kept; all by default.
 * @param errorOnlyNames - Field names censored only inside an `Error`, however it is written: in
 *   its own fields and in its chain of causes, at any depth. Given, `fieldNames` still covers the rest of
 *   the walk, usually nothing. This is the rule of `redactStrategy: 'paths'`: an `Error` anywhere
 *   in the record is converted with the default names censored inside it, and data that is not an
 *   `Error` is matched only by the configured paths.
 * @param headerNames - The names a flat header array censors; `fieldNames` by default.
 * @param errorTextToSerializer - Leave the `message` of an object under `err` to the
 *   serializer of `err`. Off by default.
 * @param pathHold - Under `'paths'`: a value with a `toJSON` it holds is written as the censor,
 *   and an `Error` as {@link writeHeldError} decides.
 * @returns A pure function mapping a value to its redacted equivalent.
 * @example
 *   const redact = createNameRedactor(['password'], '[REDACTED]')
 *   redact({ user: { deep: { password: 's' } } })
 *   // → { user: { deep: { password: '[REDACTED]' } } }
 */
export function createNameRedactor(
  fieldNames: Iterable<string>,
  censor: string,
  serializedKeys?: readonly string[],
  maxVisits: number = REDACT_MAX_VISITS,
  ownFields: OwnFieldPolicy = ALL_OWN_FIELDS,
  errorOnlyNames?: Iterable<string>,
  headerNames?: Iterable<string>,
  errorTextToSerializer: boolean = false,
  pathHold?: PathHold
): MessageRedactor {
  // Matched case-INSENSITIVELY: header names are case-insensitive by spec and only INBOUND Node
  // headers arrive lower-cased, so a hand-built bag with `Authorization` or `Cookie` must be covered.
  // One `toLowerCase()` per key (~4 % of an entry, measured); it errs toward redacting `Password` too.
  const rules: Omit<RedactRules, 'visits'> = {
    sensitive: foldedNames(fieldNames),
    headerNames: foldedNames(headerNames ?? fieldNames),
    censor,
    serializedKeys: capturedSet(serializedKeys),
    errorsAsData: serializedKeys !== undefined,
    errorTextToSerializer,
    maxVisits,
    ownFields,
    pathHold
  }
  const insideNames = errorOnlyNames === undefined ? undefined : foldedNames(errorOnlyNames)
  return (value: unknown, isRecordRoot = false, inMessage = false): unknown => {
    try {
      const visits = { count: 0, searched: 0 }
      const call: RedactRules = {
        ...rules,
        inMessage,
        headerKept: typeof value === 'object' && value !== null && weakSetHas(errorOutputs, value),
        visits,
        insideErrors: rulesInside(rules, insideNames, visits)
      }
      return walk(value, call, 0, new Set<object>(), !isRecordRoot)
    } catch {
      // The record resisted traversal (a throwing getter, a hostile proxy). It
      // cannot be proven safe, so nothing from it is emitted — a redactor must
      // fail closed, and a logging concern must never throw at its caller.
      return {
        _redactionFailed: true,
        _logKey: RESERVED_LOG_KEYS.LOGGER_REDACTION_FAILED
      } satisfies RedactionFailedEnvelope
    }
  }
}
