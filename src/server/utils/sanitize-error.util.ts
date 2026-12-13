/**
 * Hardened error serialization for the structured logging error path.
 *
 * Layer: server/utils — a pure helper consumed by `HttpExceptionFilter` (and any
 * other site that must log an arbitrary thrown value). It normalizes any
 * `unknown` into a JSON-safe {@link SanitizedError} shape while defending against
 * the things that crash naive serializers on the error path: circular
 * references, runaway `cause` chains, and `AggregateError` fan-out (both depth
 * AND width). It NEVER throws — a logging concern must never crash the request
 * that produced it.
 *
 * This complements (does not replace) Pino's built-in `err` serializer: the
 * built-in stays wired for the `err` field convention, while `sanitizeError` is
 * for call sites that need cause-chain traversal, circular-reference safety, and
 * stack scrubbing.
 */

import { bareDescriptor } from './bare-descriptor.util'
import { cutText, MAX_TEXT_LENGTH } from './bounded-text.util'
import {
  capturedSet,
  lowerCase,
  matchesPattern,
  weakSetAdd,
  weakSetHas
} from './captured-builtins.util'
import { splitCensoredHeader } from './censor-stack-header.util'
import { readStackText } from './error-stack-text.util'
import { escapeControlCharacters } from './escape-log-text.util'
import {
  linkWithoutParserText,
  optionsWithoutParserText,
  withoutParserText
} from './exposed-client-error.util'
import { hideMessagesInStack } from './hide-message-in-stack.util'
import { isError } from './is-error.util'
import {
  ALL_OWN_FIELDS,
  allowsOwnField,
  DERIVED_ERROR_FIELDS,
  withBinaryAsSize,
  withBinaryAsSizeForText,
  type OwnFieldPolicy
} from './own-field-policy.util'

/** Default number of `cause` / `AggregateError` links walked before truncating. */
export const DEFAULT_MAX_CAUSE_DEPTH = 3

/**
 * Maximum number of `AggregateError.errors` members serialized for a single node.
 * Bounds the WIDTH of the fan-out (depth is bounded separately): a `Promise.any`
 * over thousands of rejections must not turn one log call into O(N) sanitize +
 * stack-scrub work. Members past this cap collapse into a single width marker.
 */
export const MAX_AGGREGATE_ERRORS = 10

/** Sentinel substituted for a value already visited while walking the graph. */
const CIRCULAR_SENTINEL = '[Circular]'

/**
 * Marker substituted for a `cause` / aggregate branch that exceeds a budget —
 * either the cause-depth budget or the aggregate-width cap. Bounds the work done
 * against pathological (or malicious) inputs.
 */
interface TruncatedMarker {
  readonly _truncated: true
  readonly _reason: 'cause-depth-exceeded' | 'aggregate-width-exceeded'
  /** Members omitted past the width cap — present only on a width marker. */
  readonly _omitted?: number
}

/**
 * JSON-safe normalization of a thrown value. Pino's `err` serializer can consume
 * it directly.
 */
export interface SanitizedError {
  /** Error constructor name, or `'UnknownError'` for non-error inputs. */
  name: string
  /** Error message, or the stringified value for non-error inputs. */
  message: string
  /** Stack trace with `node_modules/` frames removed. Omitted when absent. */
  stack?: string
  /** Sanitized `cause`, the depth marker, or the circular sentinel. */
  cause?: SanitizedChild
  /** Sanitized `AggregateError.errors`, each possibly truncated or circular. */
  errors?: SanitizedChild[]
  /**
   * The error's own enumerable properties, copied verbatim — `code` on a Node
   * system error, `statusCode` from an HTTP layer, whatever domain fields the
   * application attached.
   *
   * The index signature exists because these keys are not knowable in advance.
   * It is the price of carrying them at all, and the alternative — nesting them
   * under a fixed key — would put the same field at two different paths
   * depending on its depth in the chain.
   */
  [key: string]: unknown
}

/**
 * A nested sanitized value: a full {@link SanitizedError}, a truncation marker
 * (depth or width), or the circular-reference sentinel.
 */
type SanitizedChild = SanitizedError | TruncatedMarker | typeof CIRCULAR_SENTINEL

/** Options accepted by {@link sanitizeError}. */
export interface SanitizeErrorOptions {
  /**
   * Maximum number of `cause` / aggregate links to walk before substituting the
   * truncation marker. Defaults to {@link DEFAULT_MAX_CAUSE_DEPTH} (3).
   */
  maxCauseDepth?: number
  /**
   * Which of an error's own fields the node carries, at every depth. Defaults to all of them.
   *
   * @internal Resolved from `errorOwnFields` by the pino factory.
   */
  ownFields?: OwnFieldPolicy
  /**
   * Censors the text of a message, at every depth: the stack of a node then opens with the censored
   * message, where the engine wrote the message. None by default.
   *
   * @internal Resolved from the redaction rules of the name `message` by the pino factory.
   */
  censorMessage?: ((text: string) => string) | undefined
}

/**
 * Normalize any thrown value into a JSON-safe {@link SanitizedError}.
 *
 * Behavior:
 *   - Non-error input → `{ name: 'UnknownError', message: String(input) }`, where a binary value
 *     is its size.
 *   - `Error` (and native subclasses: `TypeError`, `RangeError`, `SyntaxError`,
 *     …) → `{ name, message, stack }` with `node_modules/` stack frames removed.
 *   - `cause` chains are walked recursively up to `maxCauseDepth`; deeper links
 *     become the depth-truncation marker.
 *   - `AggregateError.errors` are sanitized recursively under the same depth
 *     budget, and capped at {@link MAX_AGGREGATE_ERRORS} in width (the remainder
 *     collapses to a single width marker recording the omitted count).
 *   - Circular references collapse to the `'[Circular]'` sentinel.
 *   - NEVER throws: any internal failure yields `{ name: 'SanitizeFailed', … }`.
 *
 * @param err - The thrown value to sanitize (anything).
 * @param options - Optional tuning (see {@link SanitizeErrorOptions}).
 * @returns A JSON-safe error representation.
 * @example
 *   sanitizeError(new Error('boom'))
 *   // → { name: 'Error', message: 'boom', stack: '…' }
 * @example
 *   sanitizeError(new Error('outer', { cause: new Error('inner') }))
 *   // → { name: 'Error', message: 'outer', stack: '…', cause: { name: 'Error', message: 'inner', … } }
 */
export function sanitizeError(err: unknown, options?: SanitizeErrorOptions): SanitizedError {
  const maxCauseDepth = options?.maxCauseDepth ?? DEFAULT_MAX_CAUSE_DEPTH
  return toSanitizedError(err, new WeakSet<object>(), 0, {
    maxDepth: maxCauseDepth,
    ownFields: options?.ownFields ?? ALL_OWN_FIELDS,
    censorMessage: options?.censorMessage
  })
}

/**
 * Whether a value can be read as an error.
 *
 * `instanceof Error` alone was too narrow, and the gap was a live defect. An
 * error that has ALREADY been normalized into a plain `{ name, message, stack }`
 * — which is exactly what `HttpExceptionFilter` hands to `errorStructured`, and
 * what any error crossing a process or worker boundary becomes — is not an
 * `Error` instance, so it was reported as `UnknownError` with the whole object
 * stringified into the message. The real type was lost either way: first as
 * `"Object"` from Pino's constructor-derived type, then as `"UnknownError"`
 * here.
 *
 * Structural detection also covers errors from another realm (a `vm` context, a
 * worker thread), where `instanceof` fails for reasons that have nothing to do
 * with the value being an error.
 *
 * The bar is deliberately narrow — string `name` AND string `message` — so an
 * arbitrary object does not get mistaken for an error and silently lose its
 * fields to the `{ name, message, stack }` shape.
 *
 * @internal Exported for the NestJS variadic bridge, which has to make the same
 *   judgement about a value handed to `logger.error(message, cause)` and must not
 *   make it differently — a normalized or cross-realm error dropped there is a
 *   lost cause, which is the defect that bridge exists to prevent. NOT re-exported
 *   by the package barrel.
 * @param value - The candidate value.
 * @returns `true` when the value carries a readable error shape, or is an `Error` whose
 *   shape cannot be read. Never throws.
 */
export function isErrorLike(value: unknown): value is Error {
  try {
    return readsAsError(value)
  } catch {
    // The shape could not be read, which is a property of a hostile `Error` and not a reason
    // to throw out of a logging call. A real `Error` stays one, so its cause is not dropped.
    return isError(value)
  }
}

/**
 * The structural test behind {@link isErrorLike}, which lets a throwing getter propagate.
 * `sanitizeError` relies on that: a value whose shape cannot be read at all degrades to the
 * `SanitizeFailed` node, which says so, instead of passing for an unknown value.
 */
function readsAsError(value: unknown): value is Error {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const candidate = value as { name?: unknown; message?: unknown }
  // A real `Error` needs a message that is text and no name that is text: a name that is not text
  // must not make the message pass for the text of an unknown value, which no censor reads as one.
  return (
    typeof candidate.message === 'string' && (isError(value) || typeof candidate.name === 'string')
  )
}

/** What every node of one sanitization shares: how deep the chain is walked and which fields are kept. */
interface ErrorWalk {
  readonly maxDepth: number
  readonly ownFields: OwnFieldPolicy
  readonly censorMessage: ((text: string) => string) | undefined
}

/**
 * Read the stack of a node in its own guard and scrub it, with the message censored where it opens
 * the stack.
 *
 * @param value - The error.
 * @param name - The name as it was read, once, for the node.
 * @param message - The message as it was read, once, for the node.
 * @param rawName - The name as it was read, before it was turned into text.
 * @param result - The node, marked incomplete when the stack cannot be read.
 * @param walk - What every node shares, with the censor of messages.
 * @returns The scrubbed stack, or `undefined` when there is none or it cannot be read.
 */
function readScrubbedStack(
  value: Error,
  name: string,
  message: string,
  rawName: unknown,
  result: SanitizedError,
  walk: ErrorWalk
): string | undefined {
  // A replaced first line is a size, with no message to look for in the stack.
  let isSized = false
  const onSized = (): void => {
    isSized = true
  }
  const stack = readOptional(() => readStackText(value, onSized), result)
  if (stack === undefined) return undefined
  const header = headerCensor(name, message, walk.censorMessage)
  if (typeof rawName === 'string') return scrubStack(stack, header)
  const named = withNamedHeader(stack, message, isSized)
  return scrubStack(named, header, stack.length > MAX_STACK_SCAN)
}

/** The start of the first frame: a line that begins, after white space, with `at `. */
const FRAME_LINE = /\n[ \t]+at /

/**
 * A stack whose first line is `Error: <message>`, for an error whose `name` is not text: the engine
 * wrote that name as its own text in front of the message, and it may hold a value. The frames are
 * kept. Only the part of the stack the scrub reads is searched and kept: what lies beyond it may be
 * the name.
 *
 * @param stack - The stack as the engine wrote it.
 * @param message - The message of the error.
 * @param isSized - Whether the first line is the size of a binary value.
 * @returns The stack with the name that is not text replaced by `Error`.
 */
function withNamedHeader(stack: string, message: string, isSized: boolean): string {
  const head = stack.slice(0, MAX_STACK_SCAN)
  const found = isSized || message === '' ? -1 : head.indexOf(message)
  if (found !== -1) return `Error: ${head.slice(found)}`
  const end = head.search(FRAME_LINE)
  const frames = end === -1 ? '' : head.slice(end)
  return `Error${message === '' ? '' : `: ${message}`}${frames}`
}

/**
 * Build a full {@link SanitizedError} for one node of the error graph. Wrapped in
 * a try/catch at every level so a hostile getter degrades only its own node
 * (to `SanitizeFailed`) instead of crashing the whole serialization.
 *
 * @param value - The candidate error value.
 * @param seen - References already visited (circular-reference guard).
 * @param depth - Current depth in the cause/aggregate graph.
 * @param walk - The depth budget and the own-field policy, the same for every node.
 * @returns The sanitized node (always a `SanitizedError`, never a marker).
 */
function toSanitizedError(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  walk: ErrorWalk
): SanitizedError {
  try {
    if (!readsAsError(value)) {
      return { name: 'UnknownError', message: cutText(String(withBinaryAsSizeForText(value))) }
    }

    weakSetAdd(seen, value)
    // Read once: the header censor looks for the text written to the node.
    const { message, name: rawName }: { message: string; name: unknown } = value
    const name = cutText(typeof rawName === 'string' ? rawName : 'Error')
    const result: SanitizedError = {
      name: censorName(name, walk.censorMessage),
      message: cutText(message)
    }
    // `stack` and `cause` are optional, so each is read in its own guard: an unreadable one
    // costs the node that property and marks it incomplete, instead of costing the node its
    // name and message. The name and message identify the error; if THEY cannot be read the
    // outer catch still degrades the node to the visible `SanitizeFailed` shape.
    const stack = readScrubbedStack(value, name, message, rawName, result, walk)
    if (stack !== undefined) result.stack = stack

    const isAtDepthLimit = depth >= walk.maxDepth
    const cause = readOptional(() => value.cause as unknown, result)
    if (cause !== undefined) {
      result.cause = isAtDepthLimit
        ? createDepthMarker()
        : toSanitizedChild(cause, seen, depth + 1, walk)
    }

    const aggregated = readAggregatedErrors(value)
    if (aggregated !== undefined) {
      const capped = aggregated.slice(0, MAX_AGGREGATE_ERRORS)
      result.errors = capped.map((inner) =>
        isAtDepthLimit ? createDepthMarker() : toSanitizedChild(inner, seen, depth + 1, walk)
      )
      const left = carriedOmitted(aggregated) || aggregated.length - MAX_AGGREGATE_ERRORS
      if (left > 0) result.errors.push(createWidthMarker(left))
    }

    // At EVERY depth, not only the top. The `err` serializer used to copy own properties itself, so
    // `code` survived on the error handed to the log call and vanished once that error was wrapped as
    // someone else's `cause` (measured on the published 1.2.6: a nested cause kept `name`, `message`
    // and `stack` and dropped `code` and the structured payload). The reason own properties are part
    // of the contract at the top is the reason they are part of it one level down.
    assignOwnErrorFields(result, value, walk.ownFields)

    return result
  } catch {
    // Never throw on the error path: the value carried a hostile getter or
    // otherwise resisted serialization. Degrade this node to a safe shape.
    return { name: 'SanitizeFailed', message: 'Failed to sanitize the thrown value' }
  }
}

/** Own error fields that hold the arguments of the call that failed, such as a query's `parameters`. */
const ARGUMENT_FIELDS: ReadonlySet<string> = capturedSet(['args', 'parameters'])

/** Fields of a database error that quote the row or the statement: names are kept, these are not. */
const DATABASE_VALUE_FIELDS: ReadonlySet<string> = capturedSet(['detail', 'where', 'internalQuery'])

/**
 * The shape of a SQLSTATE that is not an operating-system error code: five characters of
 * `[0-9A-Z]` whose first is not `E`. Node's own `EPIPE`, `EPERM` and `EBUSY` have the five-character
 * shape, and no class of the PostgreSQL error codes starts with `E` (Appendix A, "PostgreSQL Error
 * Codes": https://www.postgresql.org/docs/current/errcodes-appendix.html, checked against the
 * version 18 page).
 */
const SQLSTATE = /^[0-9A-DF-Z][0-9A-Z]{4}$/

/** Returned by {@link ownFieldForLog} for a field that must not be written. */
export const OMIT_OWN_FIELD: unique symbol = Symbol('omit-own-field')

/** An own data value, read from the descriptor so no getter runs and no planted `Object.prototype.value` answers. */
function ownDataValue(source: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key)
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value')
    ? descriptor.value
    : undefined
}

/**
 * Whether an error carries a SQLSTATE `code` as its own string data. The protocol guarantees that
 * field on every error a PostgreSQL server sends, and it is the same code across servers that speak
 * the protocol. `routine` and the position fields are optional on the wire, and a client library or
 * proxy may not expose `severity`, so none of them decides. Read from the property descriptor, so no
 * getter runs.
 */
function isDatabaseError(source: object): boolean {
  const code = ownDataValue(source, 'code')
  return typeof code === 'string' && matchesPattern(SQLSTATE, code)
}

/**
 * What an error's own field may be written as. A driver puts the call that failed on its error: a
 * Redis reply error carries `command: { name, args }`, a query error `parameters`, and a PostgreSQL
 * error quotes the row in `detail` and the statement in `where` and `internalQuery`. The redaction
 * matches key names only, so a value inside such a string would reach the line. These are dropped by
 * structure, not by value: `args` and `parameters` go, an error with a SQLSTATE `code` loses its
 * quoting fields and keeps `code`, `constraint`, `table`, `column`, `schema` and `routine`, and a `command` object
 * keeps only its `name`. The name is read from the property descriptor, so no getter of the
 * driver's runs. Under `errorOwnFields: 'safe'` a field not on the policy's list is not written
 * either, and in both modes a binary value is written as its size.
 *
 * @internal Shared with the redaction walk. NOT re-exported by the package barrel.
 * @param source - The error the field belongs to.
 * @param key - The own field's name.
 * @param value - The own field's value.
 * @param policy - Which own fields the configuration writes; every one by default.
 * @returns The value to write, or {@link OMIT_OWN_FIELD} when the field is not written.
 */
export function ownFieldForLog(
  source: object,
  key: string,
  value: unknown,
  policy: OwnFieldPolicy = ALL_OWN_FIELDS
): unknown {
  if (!allowsOwnField(policy, key)) return OMIT_OWN_FIELD
  if (ARGUMENT_FIELDS.has(lowerCase(key))) return OMIT_OWN_FIELD
  if (DATABASE_VALUE_FIELDS.has(key) && isDatabaseError(source)) return OMIT_OWN_FIELD
  if (key === 'cause' || key === 'errors') return withBinaryAsSize(linkWithoutParserText(value))
  if (key === 'options') return withBinaryAsSize(optionsWithoutParserText(value))
  if (key !== 'command' || typeof value !== 'object' || value === null) {
    return withBinaryAsSize(value)
  }
  const name = ownDataValue(value, 'name')
  return typeof name === 'string' ? { name } : OMIT_OWN_FIELD
}

/**
 * Store one own field on a sanitized node as an inert data property.
 *
 * @param target - The node being built; mutated in place.
 * @param key - The field's name.
 * @param value - The value to store.
 */
function defineErrorField(target: Record<string, unknown>, key: string, value: unknown): void {
  // `defineProperty` rather than `Reflect.set`, and `__proto__` is the whole
  // reason. It is an accessor inherited from `Object.prototype`, so a SET
  // walks the chain and invokes that setter — replacing the node's prototype
  // instead of storing a field. An error-like object arriving from JSON (a
  // worker boundary, a queue, an HTTP body) carries `__proto__` as an OWN
  // enumerable key, and `Object.entries` hands it over like any other.
  //
  // Measured: the node's prototype really is replaced, and with
  // `{"__proto__": null}` it loses `hasOwnProperty` and `toString`, which
  // then THROW for anything downstream that touches them — inside the one
  // path whose contract is that logging never crashes the application.
  // `Object.prototype` itself is never touched, so this is prototype
  // injection into one node rather than global pollution.
  //
  // Defining an own data property makes the key inert AND keeps its value:
  // an error that genuinely carries a `__proto__` field gets it logged as
  // the data it is.
  //
  // The descriptor is deliberately minimal — no `writable`, no
  // `configurable`. Both would default to `true` under assignment and
  // neither is observable here, because the node is built once and handed
  // on: the redaction walk is copy-on-write, verified on the built artifact
  // (a nested `password` still comes out `[REDACTED]`), and nothing else
  // writes to a node after this loop, so no test can tell the minimal descriptor from a fuller
  // one. If a future change ever needs to rewrite a field in place, it has to add `writable`
  // back, because a silent assignment would throw under the module's strict mode.
  Object.defineProperty(target, key, bareDescriptor({ value, enumerable: true }))
}

/**
 * Copy a source error's OWN enumerable properties onto a serialized node.
 *
 * Skips any key the node already holds and any key in {@link DERIVED_ERROR_FIELDS},
 * so a derived field is never shadowed by the raw one it was derived from.
 *
 * ARRAYS are skipped. `Object.entries` on an array spreads its elements as
 * indexed keys, and `isErrorLike` is structural — an array carrying string
 * `name` and `message` own properties passes it — so an array can reach here and
 * would otherwise smuggle `{"0":…,"1":…}` into the node. The same spread once
 * happened with a thrown STRING, in a real record that carried
 * `{"0":"a","1":" ",…}` beside the `UnknownError` envelope; strings can no longer
 * arrive, because the parameter is typed `object` and both callers hand over a
 * value that already passed `isErrorLike` or a node this module built.
 *
 * @internal Shared with `pino-factory`. NOT re-exported by the package barrel.
 * @param target - The node being built; mutated in place.
 * @param source - The object the node was derived from.
 * @param policy - Which own fields the configuration writes; every one by default, which is right
 *   for a node that was already built under a policy.
 * @example
 *   const node = { name: 'Error', message: 'config invalid' }
 *   assignOwnErrorFields(node, Object.assign(new Error('config invalid'), {
 *     code: 'BYMAX_CONFIG_VALIDATION',
 *     message: 'ignored — the node derives this one'
 *   }))
 *   // node → { name: 'Error', message: 'config invalid', code: 'BYMAX_CONFIG_VALIDATION' }
 * @example
 *   // `__proto__` is stored as data, never applied as a prototype.
 *   const node = {}
 *   assignOwnErrorFields(node, JSON.parse('{"__proto__":{"toJSON":1}}'))
 *   Object.getPrototypeOf(node) === Object.prototype  // true
 */
export function assignOwnErrorFields(
  target: Record<string, unknown>,
  source: object,
  policy: OwnFieldPolicy = ALL_OWN_FIELDS
): void {
  try {
    const own = Array.isArray(source) ? {} : (source as Record<string, unknown>)
    for (const [key, field] of Object.entries(own)) {
      // Before the conversion, which reads an `errors` list whole.
      if (Object.hasOwn(target, key) || DERIVED_ERROR_FIELDS.has(key)) continue
      const value = ownFieldForLog(own, key, field, policy)
      if (value !== OMIT_OWN_FIELD) defineErrorField(target, key, value)
    }
  } catch {
    // A hostile own-property enumeration degrades to a node without its own fields
    // rather than failing the entry: `Object.entries` reads every value before the
    // loop copies one, so nothing is half-copied, and the never-throw contract on
    // this path is absolute. The node SAYS it is incomplete.
    markIncomplete(target)
  }
}

/**
 * Say, on a node, that some of what it should carry could not be read.
 *
 * The whole-value path degrades to a visible `SanitizeFailed` shape; this is the same
 * visibility for a node that kept its identity but lost a property: an error entry that
 * silently lacks its `code`, its stack or its cause would read as a complete one.
 * `Reflect.defineProperty` reports a refusal instead of throwing, which keeps the
 * never-throw contract on a node that cannot take the marker.
 *
 * @param target - The node being built; mutated in place.
 */
function markIncomplete(target: Record<string, unknown>): void {
  Reflect.defineProperty(
    target,
    '_errorFieldsIncomplete',
    bareDescriptor({ value: true, enumerable: true })
  )
}

/**
 * Read one optional property of an error, or mark the node incomplete when the read throws.
 *
 * @param read - Reads the property; may throw on a hostile getter.
 * @param node - The node being built; marked incomplete on a throw.
 * @returns The value, or `undefined` when it is absent or could not be read.
 */
function readOptional<T>(read: () => T, node: Record<string, unknown>): T | undefined {
  try {
    return read()
  } catch {
    markIncomplete(node)
    return undefined
  }
}

/**
 * Sanitize a nested value (a `cause` or an aggregate member), collapsing a
 * already-visited reference to the circular sentinel before recursing.
 *
 * @param value - The nested candidate value.
 * @param seen - References already visited.
 * @param depth - Current depth in the graph.
 * @param walk - The depth budget and the own-field policy.
 * @returns The sanitized child, or the circular sentinel.
 */
function toSanitizedChild(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  walk: ErrorWalk
): SanitizedChild {
  // `WeakSet.has` answers `false` for a primitive, so no test of the type comes first.
  if (weakSetHas(seen, value as object)) {
    return CIRCULAR_SENTINEL
  }
  // Below the top the library is what writes the error, so a parser error gives way to its text.
  return toSanitizedError(isError(value) ? withoutParserText(value) : value, seen, depth, walk)
}

/**
 * The number of members a list the redaction walk already capped says it left out, or 0.
 *
 * Such a list ends in its width marker, one past the cap, and that number is kept instead of
 * recounting the marker as one more member. The last element is caller data, so it is read only
 * for a list of exactly that length, each field once, and trusted only as a positive integer on a
 * marker flagged `_truncated`. Anything else, including a getter that throws, is not a marker.
 *
 * @param list - The `errors` of an `AggregateError`.
 * @returns The carried count, or 0 when the last element is not a width marker.
 */
function carriedOmitted(list: readonly unknown[]): number {
  // A shorter list has no element at the cut position, so only a longer one is ruled out here.
  if (list.length > MAX_AGGREGATE_ERRORS + 1) return 0
  try {
    const cut = list.at(MAX_AGGREGATE_ERRORS) as Partial<TruncatedMarker> | undefined
    const omitted = cut?._truncated === true ? cut._omitted : undefined
    return Number.isInteger(omitted) ? Math.max(omitted as number, 0) : 0
  } catch {
    return 0
  }
}

/**
 * Read an `AggregateError`-style `errors` array without widening to `any`.
 *
 * @param value - An error value that may carry inner errors.
 * @returns The inner errors as `unknown[]`, or `undefined` when absent.
 */
function readAggregatedErrors(value: Error): unknown[] | undefined {
  // `errors` is not on the `Error` type; read it through a structural view so
  // the members stay `unknown` rather than the `any[]` of the lib's
  // `AggregateError` declaration.
  const candidate: unknown = (value as { errors?: unknown }).errors
  return Array.isArray(candidate) ? candidate : undefined
}

/**
 * How much of a stack is read before dependency frames are dropped: enough that frames of the
 * application survive a run of dependency frames, and small enough that the filter never splits
 * megabytes of text.
 */
export const MAX_STACK_SCAN = 8 * MAX_TEXT_LENGTH

/** The name and the message of an error and what the message became when it was censored. */
export interface HeaderCensor {
  readonly name: string
  /** The name as the stack writes it, after {@link censorName}. */
  readonly censoredName: string
  readonly message: string
  readonly censored: string
}

/** How long a name can be and still be read as a name of a class. */
const MAX_PLAIN_NAME = 64

/** The shape of the name of a class, or of a code that names one: `TypeError`, `pg.DatabaseError`, `E_TIMEOUT`. */
const PLAIN_NAME = /^[A-Za-z_$][\w$.-]*$/

/**
 * The name of an error as it is written: a name that reads as a name (identifier-shaped and at most
 * {@link MAX_PLAIN_NAME} characters) is kept, so the types that aggregate keep working; any other,
 * which is text that can hold a value, passes the censor of the message. A secret that is written as
 * a short identifier in the name is not found by shape: it is the own-field limit the README states.
 *
 * @param name - The name of the error, cut.
 * @param censorMessage - Censors the text of a message, when something does.
 * @returns The name to write. A censor that cannot answer leaves an empty name, never the text.
 */
export function censorName(
  name: string,
  censorMessage: ((text: string) => string) | undefined
): string {
  if (censorMessage === undefined || name === '') return name
  if (name.length <= MAX_PLAIN_NAME && matchesPattern(PLAIN_NAME, name)) return name
  try {
    return censorMessage(name)
  } catch {
    return ''
  }
}

/**
 * The pair that censors the header of the stack of an error, or `undefined` when nothing censors
 * messages or the message is not text.
 *
 * @param message - The message as the error carries it.
 * @param censorMessage - Censors the text of a message, when something does.
 * @returns The message and its censored form.
 */
export function headerCensor(
  name: unknown,
  message: unknown,
  censorMessage: ((text: string) => string) | undefined
): HeaderCensor | undefined {
  if (typeof message !== 'string' || censorMessage === undefined) return undefined
  const named = typeof name === 'string' ? name : ''
  const censoredName = censorName(named, censorMessage)
  try {
    return { name: named, censoredName, message, censored: censorMessage(message) }
  } catch {
    // A censor that cannot answer leaves nothing to show: the message is removed from the header,
    // never kept, because keeping it would leave the text the censor was asked to hide.
    return { name: named, censoredName, message, censored: '' }
  }
}

/**
 * The stack with its name replaced where it opens the stack, when the name was censored: the stack
 * of a name that is text holds that text before the message.
 */
function censorStackName(stack: string, header: HeaderCensor): string {
  return header.name !== '' && stack.startsWith(header.name)
    ? header.censoredName + stack.slice(header.name.length)
    : stack
}

/**
 * The stack with the message of the error censored where it opens the stack and everywhere the lines
 * below repeat it, as a library does with `Caused by: ...`. The header is left as it was written: the
 * name in it may hold the same text as the message and stays.
 */
function censorMessageInStack(stack: string, header: HeaderCensor): string {
  const [opened, rest] = splitCensoredHeader(
    censorStackName(stack, header),
    header.censoredName,
    header.message,
    header.censored
  )
  return header.censored === header.message
    ? opened + rest
    : opened +
        hideMessagesInStack(
          rest,
          [header.message],
          header.censored,
          Math.max(0, MAX_STACK_SCAN - (stack.length - rest.length))
        )
}

/**
 * Remove `node_modules/` frames from a stack trace so logs surface app code, and cut it at
 * {@link MAX_TEXT_LENGTH}.
 *
 * @internal Exported so the semconv `exception.stacktrace` attribute carries the
 *   SAME scrubbed stack as the legacy `err.stack`. Emitting one scrubbed and one
 *   raw would mean a consumer switching to `errorFormat: 'semconv'` silently
 *   lost the scrubbing they had. NOT re-exported by the package barrel.
 * @param stack - The raw stack trace.
 * @param header - The message of the error and its censored form: the stack opens with the message,
 *   which is replaced there before the lines are filtered and escaped, so the text that is looked for
 *   is the one the engine wrote. None by default.
 * @param wasLonger - The stack was cut before it reached here, so the suffix is added whatever its
 *   length now.
 * @returns The stack with dependency frames stripped, at most {@link MAX_TEXT_LENGTH} characters
 *   followed by the truncation suffix when it was longer.
 * @example
 *   scrubStack('Error: boom\n at app (/srv/src/a.ts:1:1)\n at dep (/srv/node_modules/p/i.js:2)')
 *   // → 'Error: boom\n at app (/srv/src/a.ts:1:1)'
 */
export function scrubStack(stack: string, header?: HeaderCensor, wasLonger = false): string {
  // Control characters are escaped here, not only in the message: `pino-pretty`
  // prints the stack RAW rather than as a JSON string, and a stack's first line
  // repeats the error message. Without this, attacker-supplied text reaches the
  // terminal through `err.stack` even when `msg` is already pinned. Newlines are
  // preserved — a stack is legitimately multi-line.
  // The scan is the same bound for every stack and every message: how much is read never depends on
  // how long the message is, which a caller controls.
  // The part searched for the message reaches as far past the scan bound as the message is long, so a
  // message that starts before the bound is found whole and hidden whole; the text kept stands for the
  // bound and no more, however much the hidden messages shrink it.
  const window = stack.slice(0, MAX_STACK_SCAN + (header?.message.length ?? 0))
  const scrubbed = escapeControlCharacters(
    (header === undefined ? window : censorMessageInStack(window, header))
      .slice(0, MAX_STACK_SCAN)
      .split('\n')
      .filter((line) => !line.includes('node_modules'))
      .join('\n')
  )
  return cutText(scrubbed, wasLonger || stack.length > MAX_STACK_SCAN)
}

/**
 * Create a depth-truncation marker for a `cause` / aggregate branch that ran
 * past the depth budget.
 *
 * @returns A new depth {@link TruncatedMarker}.
 */
export function createDepthMarker(): TruncatedMarker {
  return { _truncated: true, _reason: 'cause-depth-exceeded' }
}

/**
 * Create a width-truncation marker recording how many `AggregateError` members
 * were omitted past {@link MAX_AGGREGATE_ERRORS}.
 *
 * @param omitted - Count of omitted members.
 * @returns A new width {@link TruncatedMarker}.
 */
export function createWidthMarker(omitted: number): TruncatedMarker {
  return { _truncated: true, _reason: 'aggregate-width-exceeded', _omitted: omitted }
}
