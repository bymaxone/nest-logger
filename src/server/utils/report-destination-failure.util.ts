/**
 * Structured failure reporting for log destinations, written to `process.stderr`.
 *
 * Layer: server/utils — the one place that formats a destination failure, shared
 * by every stage that reports one: `DestinationRegistry` (a sink that failed `onInit`
 * or a lifecycle hook), `destinationToStream` (a sink that failed a `write`) and the
 * unexpected-error sink (a report it had to drop).
 *
 * Why stderr and never the logger: `destinations` REPLACES the default stdout
 * sink, so the sinks that just failed may be the only ones there are. Reporting a
 * broken sink *through the sink set* is a feedback loop, and in the total-failure
 * case it delivers the explanation into the dead sink. Stderr is outside the
 * fan-out, and every container runtime collects it.
 *
 * One function rather than one per stage, so both reports share a wire shape and
 * an operator greps a single `logKey` regardless of which stage failed.
 */
import type { ReservedLogKey } from '../../shared/constants/reserved-log-keys.constants'
import type { LogLevel } from '../../shared/types/log-level.type'
import { LOG_LEVEL_PRIORITY } from '../constants/log-levels.constants'
import { weakMapGet, weakMapHas, weakMapSet } from './captured-builtins.util'
import { toBoundedMessage, toSingleLineMessage } from './escape-log-text.util'
import { isError } from './is-error.util'
import { withBinaryAsSizeForText } from './own-field-policy.util'
import { writeStderrSafely } from './safe-stdio.util'
import { censorName } from './sanitize-error.util'

/** Hides what a text holds under the rule of the `message` of an entry, and answers the text to write. */
export type MessageCensor = (text: string) => string

/**
 * Write one structured destination-failure line to `process.stderr`.
 *
 * Errors from stderr itself are swallowed — it can be a closed pipe (`node app |
 * head`), and reporting a broken sink must never become the crash it exists to
 * prevent. The fail-soft contract is absolute.
 *
 * @param logKey - The reserved key classifying the stage that failed.
 * @param name - The failing destination's name.
 * @param cause - The thrown or rejected value, in whatever shape it arrived.
 * @param msg - Library text explaining what happens to the entry. It never holds the name of the
 *   destination or the error: those are host values, and they have fields of their own.
 * @param suppressed - How many failures since the last line were not reported, when a report is
 *   throttled. `suppressed` is omitted from the line when it is 0.
 * @param censorMessage - The censor of the `message` of an entry, applied to the message of the
 *   cause so a secret in it is hidden as it is in `err.message`. Without one the message is only
 *   bounded and escaped.
 */
export function reportDestinationFailure(
  logKey: ReservedLogKey,
  name: string,
  cause: unknown,
  msg: string,
  suppressed = 0,
  censorMessage?: MessageCensor
): void {
  // Escaped per sink, like every other path that can reach a terminal.
  // `JSON.stringify` escapes C0 and nothing else, so DEL, the C1 range
  // (U+0085 NEL included), U+2028 and U+2029 survive verbatim into a line an
  // operator reads in a terminal — enough to drive it or to forge a rendered
  // entry. `destination` is consumer-named and `cause` is often remote-derived.
  writeStderrSafely(
    JSON.stringify({
      level: 'error',
      logKey,
      destination: toSingleLineMessage(name),
      err: describeCause(cause, censorMessage),
      msg: toSingleLineMessage(msg),
      ...(suppressed > 0 ? { suppressed } : {})
    }) + '\n'
  )
}

/** What the report says about a cause it cannot read: the stage and the sink still print. */
const UNREADABLE_CAUSE = { type: 'UnknownError', message: 'unreadable value' } as const

/** The text of a part of a cause: a binary value in it is written as its size. */
function asText(value: unknown): string {
  return String(withBinaryAsSizeForText(value))
}

/**
 * The cause as a `{ type, message }` pair, or {@link UNREADABLE_CAUSE} when reading it throws.
 *
 * Coercion is INSIDE the guard, not above it. `String(cause)` on a value with a throwing
 * `toString`/`Symbol.toPrimitive` or none at all (a null-prototype object), and the
 * `name`/`message` reads on an `Error` with hostile getters, all throw — and from
 * `DestinationRegistry` this runs inside the catch that is supposed to keep a bad sink
 * from mattering, so an escape there would abort application bootstrap. The never-throw
 * contract has to cover reading the value, not just writing it.
 *
 * The failure of reading degrades the DETAIL and never the report: dropping the line
 * would leave a sink that stopped receiving entries with no trace anywhere, since the
 * destination and the stage do not depend on the cause being readable.
 *
 * The message passes `censorMessage` before it is bounded, so a secret in it is hidden as it is in
 * `err.message` of an entry. A censor that throws is read like a cause that cannot be read: the
 * detail degrades to {@link UNREADABLE_CAUSE} and the message is never written whole.
 *
 * @internal Shared with the OpenTelemetry detector's broken-install warning. NOT
 * re-exported by the package barrel.
 * @param cause - The thrown or rejected value, in whatever shape it arrived.
 * @param censorMessage - The censor of the `message` of an entry, when there is one.
 */
export function describeCause(
  cause: unknown,
  censorMessage?: MessageCensor
): { type: string; message: string } {
  const censor = censorMessage ?? ((text: string): string => text)
  try {
    return isError(cause)
      ? {
          type: toBoundedMessage(censorName(asText(cause.name), censorMessage)),
          message: toBoundedMessage(censor(asText(cause.message)))
        }
      : { type: 'UnknownError', message: toBoundedMessage(censor(asText(cause))) }
  } catch {
    return UNREADABLE_CAUSE
  }
}

/**
 * Read a destination's `name` without letting that read abort the caller.
 *
 * `ILogDestination` declares `readonly name: string`, which does not stop a
 * consumer implementing it as a getter. Every reporter below is called from
 * inside a `catch` that exists to keep one bad sink from mattering, so a name
 * read at the CALL SITE puts the throw back outside the guard: from
 * `onModuleInit` it aborts bootstrap, and from the write adapter it skips the
 * stream callback and becomes an unhandled rejection.
 *
 * Escaping is left to the reporters, which already apply it to everything they
 * emit; this only guarantees a string comes back.
 *
 * @param destination - The destination whose name is needed for a report.
 * @returns The name, or `'unknown'` when reading it throws.
 *
 * @example
 * ```ts
 * const hostile = {
 *   get name(): string {
 *     throw new Error('boom')
 *   }
 * }
 * safeDestinationName(hostile) // 'unknown', instead of throwing at the call site
 * ```
 */
export function safeDestinationName(destination: { readonly name: string }): string {
  try {
    return String(destination.name)
  } catch {
    return 'unknown'
  }
}

/**
 * Whether a value is one of the six levels this library recognises.
 *
 * The widening is on the ARRAY, not on the value: reading `readonly LogLevel[]` as
 * `readonly unknown[]` is always true, whereas asserting the value to be a `LogLevel`
 * in order to ask whether it IS one states the very thing being checked. Widening to
 * `unknown[]` rather than `string[]` also drops a `typeof` guard that `includes`
 * already covers — strict equality against six strings rejects every other type —
 * and with it a branch only a forged value could ever exercise.
 *
 * @param value - Any value, typically read from consumer-controlled configuration.
 * @returns `true` when the value is a recognised level.
 */
function isLogLevel(value: unknown): value is LogLevel {
  return (LOG_LEVEL_PRIORITY as readonly unknown[]).includes(value)
}

/**
 * First answer per destination, so two readers cannot get different ones. Declared
 * ABOVE the JSDoc below on purpose: a declaration between a comment block and the
 * function it documents steals that comment, leaving the export undocumented.
 */
const resolvedMinLevels = new WeakMap<object, LogLevel | undefined>()

/**
 * Read a destination's `minLevel` without letting that read abort the caller, and
 * without trusting what it returns.
 *
 * `readonly minLevel?: LogLevel` does not stop a consumer implementing it as a
 * getter. It is read in two places that must not throw: the Pino factory, which
 * builds the multistream entry BEFORE any lifecycle hook runs — a throw there
 * fails provider construction and the application never starts — and the
 * registry's init loop, on both branches including the catch that exists so a
 * failing destination cannot abort bootstrap.
 *
 * The first answer is CACHED per destination, and that is the point rather than an
 * optimisation. Nothing stops the getter being stateful, and the value is read by
 * two independent consumers: the factory, which fixes the multistream entry's level,
 * and the registry, which records the same destination's health level. A getter
 * returning `info` to one and `error` to the other would let an `error` sink be
 * credited with covering held `info` entries — and a buffering destination would
 * discard its only copy of them. Pinning the first read makes the two agree by
 * construction. `readonly minLevel?: LogLevel` says it should not change anyway.
 *
 * The VALUE is checked too, not only the read. `readonly minLevel?: LogLevel` is a
 * compile-time claim, and a JavaScript consumer — or a miscast one — can return any
 * string. An unrecognised level is not rejected by `pino.multistream`: it builds
 * without complaint and the entry then matches NOTHING, so that destination receives
 * zero entries while the registry, whose `indexOf` returns `-1` and loses the
 * comparison, records it as covering the module level. Measured: a sink configured
 * with an invalid level received 0 of 3 emitted entries, silently. Silent total loss
 * is the worst outcome available here, so an unrecognised value is treated as absent
 * and the destination falls back to the module level, where it receives entries.
 * `validateOptions` already holds `options.level` to this same list; this is that
 * check reaching the place it had not.
 *
 * @param destination - The destination whose configured level is needed.
 * @returns The configured level, or `undefined` when absent, unreadable OR not a
 *   recognised level — the same answer for all three, since each means "no usable
 *   per-destination level". Stable across calls for a given destination.
 *
 * @example
 * ```ts
 * const hostile = {
 *   get minLevel(): LogLevel {
 *     throw new Error('boom')
 *   }
 * }
 * safeMinLevel(hostile) // undefined, instead of throwing at the call site
 * ```
 */
export function safeMinLevel(destination: { readonly minLevel?: LogLevel }): LogLevel | undefined {
  if (weakMapHas(resolvedMinLevels, destination)) {
    return weakMapGet(resolvedMinLevels, destination)
  }
  let resolved: LogLevel | undefined
  try {
    const read: unknown = destination.minLevel
    resolved = isLogLevel(read) ? read : undefined
  } catch {
    // Deliberately empty: `resolved` is already `undefined` from its declaration
    // and nothing assigned to it before the throw, so re-assigning it here would
    // restate the initializer. Writing it out left a mutant no test could kill —
    // emptying the block changed no output for any input — and an equivalent
    // mutant that can be deleted instead of annotated should be.
  }
  weakMapSet(resolvedMinLevels, destination, resolved)
  return resolved
}
