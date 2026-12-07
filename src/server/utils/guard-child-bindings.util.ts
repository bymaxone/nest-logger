/**
 * Redaction of what reaches a line through `child()` and `setBindings()` of the Pino instance.
 *
 * Layer: server/utils. Pino writes bindings into the instance when they are passed: `child()` swaps
 * the `bindings` formatter for one that returns its input unless the options bring another, and
 * `setBindings()` runs whatever formatter the instance holds. The options of a child can also replace
 * the record formatter and the serializers. Both methods are redefined on the instance the factory
 * builds, and every child inherits them through its prototype.
 *
 * Under the `'names'` strategy the objects of the message placeholders are walked too, by
 * {@link guardMessageValues}, which a child with format options of its own needs again.
 */
import type { ChildLoggerOptions, Logger as PinoLogger } from 'pino'

import { bareDescriptor } from './bare-descriptor.util'
import { binaryAsField } from './binary-values.util'
import { guardMessageValues, redactMessageOutput } from './guard-message-values.util'
import type { MessageRedactor, Redactor } from './redact-by-name.util'

const apply = Reflect.apply
const create = Object.create
const defineProperty = Object.defineProperty
const entries = Object.entries
const fromEntries = Object.fromEntries
const get = Reflect.get
const getOwnPropertyDescriptors = Object.getOwnPropertyDescriptors
const getPrototypeOf = Object.getPrototypeOf
const hasOwn = Object.hasOwn
const ownKeys = Reflect.ownKeys

/** What the logger of the module redacts and formats with. */
export interface ChildGuard {
  /** The redactor of bindings. */
  readonly redactBindings: Redactor
  /** The redactor that walks by name under every strategy. */
  readonly redactSerialized: MessageRedactor
  /** The record formatter of the module, which redacts the record. */
  readonly formatRecord: (record: Record<string, unknown>) => Record<string, unknown>
}

type Callable = (input: unknown) => unknown
type AnyCallable = (...inputs: unknown[]) => unknown

/** `run` with what the function it wraps returns passed through `then`, keeping `this`. */
function followedBy(run: unknown, then: Callable): unknown {
  if (typeof run !== 'function') return run
  return function (this: unknown, ...inputs: unknown[]): unknown {
    return then(apply(run as AnyCallable, this, inputs))
  }
}

/** What was given, for bindings the module does not walk. */
const asPassed: Redactor = (value: unknown): unknown => value

/**
 * A copy of `source` with some members replaced. The prototype and the other members stay as they
 * are, because Pino reads them from the object it is given, and a frozen source can be copied.
 */
function replacing(source: object, replaced: Readonly<Record<string, unknown>>): object {
  const own = getOwnPropertyDescriptors(source)
  // Bare, so that a `get` or a `set` planted on the root is not read as part of a descriptor.
  const kept = ownKeys(own).map(
    (name) => [name, bareDescriptor(get(own, name) as PropertyDescriptor)] as const
  )
  const added = entries(replaced).map(([key, value]) => [key, bareDescriptor({ value })] as const)
  // A later pair replaces an earlier one of the same key, and no setter runs for either.
  const descriptors = fromEntries([...kept, ...added])
  return create(getPrototypeOf(source) as object | null, descriptors) as object
}

/** The formatters of a child's options, with the module's redaction after each of the host's. */
function guardFormatters(formatters: object, guard: ChildGuard): object {
  const { bindings, level, log } = formatters as NonNullable<ChildLoggerOptions['formatters']>
  // With none of its own, which stays so here, the child gets the `bindings` formatter of Pino,
  // which returns its input, and keeps the `log` formatter of its parent, which already redacts.
  // Pino's redact paths never reach what `level` returns, so that is walked by name under every
  // strategy.
  return replacing(formatters, {
    bindings: followedBy(bindings, (output) => guard.redactBindings(output)),
    level: followedBy(level, (output) => guard.redactSerialized(output)),
    // A formatter that returns nothing is passed on as it is: Pino writes no fields for it.
    log: followedBy(log, (output) =>
      output ? guard.formatRecord(output as Record<string, unknown>) : output
    )
  })
}

/**
 * The serializers of a child's options, each with its output redacted like a module serializer's.
 * Only string keys are copied: Pino 10 runs no serializer under a symbol.
 *
 * When `keepsMessageWalk`, what a `msg` serializer returns is redacted as a message, and a `msg`
 * entry that holds no serializer is left out, because Pino would put it in the place of the walk of
 * the message that the child inherits.
 */
function guardSerializers(
  serializers: object,
  redact: MessageRedactor,
  keepsMessageWalk: boolean
): object {
  // As an object, so that a primitive given as `serializers` is read by key and not refused.
  const source = Object(serializers) as object
  const guarded: Record<PropertyKey, unknown> = {}
  const plain: Callable = (output) => redact(output)
  const asMessage = redactMessageOutput(keepsMessageWalk ? 'names' : 'paths', redact)
  for (const key in source) {
    const given: unknown = get(source, key)
    if (keepsMessageWalk && key === 'msg' && !given) continue
    const value = followedBy(given, key === 'msg' ? asMessage : plain)
    defineProperty(guarded, key, bareDescriptor({ value, enumerable: true }))
  }
  return guarded
}

/** The options of a child with the module's redaction composed into what they replace. */
function guardOptions(options: unknown, guard: ChildGuard, keepsMessageWalk: boolean): unknown {
  if (typeof options !== 'object' || options === null) return options
  const { formatters, serializers } = options as ChildLoggerOptions
  const replaced: Record<string, unknown> = {}
  // Own members only, as Pino reads these two.
  if (hasOwn(options, 'formatters') && formatters) {
    replaced['formatters'] = guardFormatters(formatters, guard)
  }
  if (hasOwn(options, 'serializers') && serializers) {
    const redact = guard.redactSerialized
    replaced['serializers'] = guardSerializers(serializers, redact, keepsMessageWalk)
  }
  return replacing(options, replaced)
}

/**
 * Redefine `child` and `setBindings` on a Pino instance so that bindings are redacted before Pino
 * writes them, and what the options of a child replace is redacted too. Under `'names'`, so are the
 * objects of the message placeholders.
 *
 * @param logger - The Pino instance the factory built.
 * @param redaction - The redaction of the module.
 * @param options - The strategy. Under `'paths'`, bindings are passed on as they are, so the
 *   formatters and serializers of the child options receive the objects the caller passed, and the
 *   message is written as Pino writes it.
 * @returns `logger`.
 * @throws Error `LOGGER_PINO_UNSUPPORTED` under `'names'`, from {@link guardMessageValues}.
 */
export function guardChildBindings(
  logger: PinoLogger,
  redaction: ChildGuard,
  options: { readonly redactStrategy: 'names' | 'paths' }
): PinoLogger {
  const byName = options.redactStrategy === 'names'
  const asFields: Redactor = (value) => redaction.redactBindings(binaryAsField(value), true)
  const guard = { ...redaction, redactBindings: byName ? asFields : asPassed }
  const guardChildMessages = byName
    ? guardMessageValues(logger, redaction.redactSerialized)
    : undefined
  const nativeChild: unknown = logger.child
  const nativeSetBindings: unknown = logger.setBindings
  // Missing bindings are passed on as they are, so Pino answers for them.
  const redacted = (bindings: unknown): unknown =>
    bindings ? guard.redactBindings(bindings) : bindings

  const child = function (this: PinoLogger, bindings: unknown, options?: unknown): unknown {
    const built = apply(nativeChild as AnyCallable, this, [
      redacted(bindings),
      guardOptions(options, guard, byName)
    ])
    guardChildMessages?.(built as object)
    return built
  }
  const setBindings = function (this: PinoLogger, bindings: unknown): void {
    apply(nativeSetBindings as Callable, this, [redacted(bindings)])
  }
  const open = { writable: true, configurable: true }
  defineProperty(logger, 'child', bareDescriptor({ ...open, value: child }))
  defineProperty(logger, 'setBindings', bareDescriptor({ ...open, value: setBindings }))
  return logger
}
