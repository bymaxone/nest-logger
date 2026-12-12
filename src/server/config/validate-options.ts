/**
 * Structural validator for `BymaxLoggerModuleOptions`.
 *
 * Layer: server/config — runs at module bootstrap before any Pino instance
 * is created. Throws actionable English errors prefixed with
 * `[BymaxLoggerModule]` so consumers can grep for them in CI logs.
 *
 * Constraint: zero external runtime deps (no zod). The validator hand-rolls
 * the checks against the closed `LogLevel` set sourced from
 * `LOG_LEVEL_PRIORITY` so the two cannot drift.
 *
 * Every option is checked here because each is read later, per entry or per
 * request, as a function, an array, a string or a boolean. A value of the wrong
 * kind fails there, far from its cause, or does not fail at all: the string
 * `'false'` is truthy, an unknown `fieldFormat` behaves as `camelCase`, `null`
 * spreads to nothing.
 */
import { types } from 'node:util'

import {
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  MAX_ENTRY_SIZE_BYTES,
  MAX_QUEUE_MAX_BYTES,
  MAX_STRING_LENGTH_LIMIT,
  MIN_QUEUE_MAX_BYTES,
  MIN_STRING_LENGTH_LIMIT
} from '../constants/lifecycle-timeouts.constants'
import { LOG_LEVEL_PRIORITY } from '../constants/log-levels.constants'
import type { BymaxLoggerModuleOptions } from '../interfaces/logger-module-options.interface'
import { dropUnsetOptions } from './drop-unset-options'
import { refuse } from './options-refusal.util'

/**
 * Throw the `[BymaxLoggerModule]` error for one option, naming it by its path.
 *
 * @param path - The option, or the member of a list, that was refused.
 * @param rule - What it must be.
 * @param got - What it was.
 * @param wasGiven - Whether `got` is a value that was given: `true` for a member of a list, which is
 *   always present even when it is `undefined`; by default only a value that is not `undefined`,
 *   so a member that is missing keeps no clause.
 */
function reject(path: string, rule: string, got?: unknown, wasGiven = got !== undefined): never {
  const received = wasGiven ? `. Received ${describeValue(got)}` : ''
  refuse(`[BymaxLoggerModule] options.${path} ${rule}${received}`)
}

/**
 * What a rejected value was: its type, and nothing of its content. A value handed to an option can
 * be a secret read from a config file, so only a finite number, which cannot be one, is printed.
 */
function describeValue(value: unknown): string {
  switch (typeof value) {
    case 'number':
      return Number.isFinite(value) ? `the number ${String(value)}` : 'a number that is not finite'
    case 'string':
      return 'a string'
    case 'boolean':
      return 'a boolean'
    case 'bigint':
      return 'a bigint'
    case 'symbol':
      return 'a symbol'
    case 'function':
      return 'a function'
    case 'undefined':
      return 'undefined'
    default:
      if (value === null) return 'null'
      return Array.isArray(value) ? 'an array' : 'an object'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

/** `value`, when defined, must be a boolean. */
function checkBoolean(path: string, value: unknown): void {
  if (value !== undefined && typeof value !== 'boolean') {
    reject(path, 'must be a boolean', value)
  }
}

/** `value`, when defined, must be a non-empty string. */
function checkNonEmptyString(path: string, value: unknown): void {
  if (value !== undefined && !isNonEmptyString(value)) {
    reject(path, 'must be a non-empty string', value)
  }
}

/** A group option (`http`, `otel`) is spread over its defaults, so it must be an object. */
function checkGroup(path: string, value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) reject(path, 'must be an object', value)
  return value
}

/** The longest a `redactPaths` entry may be: a name is compared against every key, so its length bounds that work. */
const MAX_REDACT_PATH_LENGTH = 256

/** The largest delay a timer holds; a larger one fires at once. */
const MAX_TIMER_MS = 2_147_483_647

/** `value`, when defined, must be an integer from 1 to {@link MAX_TIMER_MS}. */
function checkTimerMs(path: string, value: unknown): void {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_TIMER_MS) {
    reject(path, `must be an integer from 1 to ${String(MAX_TIMER_MS)}`, value)
  }
}

/** `destinationQueue.maxBytes`: `0` for no bound, otherwise an integer in the documented range. */
function validateQueue(options: BymaxLoggerModuleOptions): void {
  const queue = checkGroup('destinationQueue', options.destinationQueue)
  const maxBytes = queue?.['maxBytes']
  if (maxBytes === undefined || maxBytes === 0) return
  if (
    typeof maxBytes !== 'number' ||
    !Number.isInteger(maxBytes) ||
    maxBytes < MIN_QUEUE_MAX_BYTES ||
    maxBytes > MAX_QUEUE_MAX_BYTES
  ) {
    reject(
      'destinationQueue.maxBytes',
      `must be 0 (no bound) or an integer from ${String(MIN_QUEUE_MAX_BYTES)} to ${String(MAX_QUEUE_MAX_BYTES)}`,
      maxBytes
    )
  }
}

/**
 * `maxStringLength`, when given, must be an integer from {@link MIN_STRING_LENGTH_LIMIT} up, and
 * the `redactCensor` may not be longer than it: the cut would otherwise truncate the censor, the
 * text a consumer looks for in place of a secret.
 */
function validateStringLimit(options: BymaxLoggerModuleOptions): void {
  const limit: unknown = options.maxStringLength
  if (limit === undefined) return
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < MIN_STRING_LENGTH_LIMIT ||
    limit > MAX_STRING_LENGTH_LIMIT
  ) {
    reject(
      'maxStringLength',
      `must be an integer from ${String(MIN_STRING_LENGTH_LIMIT)} to ${String(MAX_STRING_LENGTH_LIMIT)}`,
      limit
    )
  }
  refuseCensorBeyondLimit(options.redactCensor, limit)
}

/**
 * Refuses a `redactCensor` longer than the `maxStringLength` it is set with: the cut would shorten
 * the text a consumer looks for in place of a secret. The factory that builds the logger calls it
 * too, so a derived backend that hands it resolved options it built itself is held to the same rule.
 *
 * @param censor - The configured censor.
 * @param limit - The configured `maxStringLength`.
 * @throws Error When `censor` is a string longer than `limit`; the message never holds the censor.
 */
export function refuseCensorBeyondLimit(censor: unknown, limit: number): void {
  if (typeof censor === 'string' && censor.length > limit) {
    reject(
      'redactCensor',
      `must be at most ${String(limit)} characters when maxStringLength is set`
    )
  }
}

/** `destinationHookTimeoutMs` and the `shutdown` group, whose drain may not outlast its total. */
function validateLifecycle(options: BymaxLoggerModuleOptions): void {
  checkTimerMs('destinationHookTimeoutMs', options.destinationHookTimeoutMs)
  const shutdown = checkGroup('shutdown', options.shutdown)
  if (shutdown === undefined) return
  checkTimerMs('shutdown.timeoutMs', shutdown['timeoutMs'])
  checkTimerMs('shutdown.drainTimeoutMs', shutdown['drainTimeoutMs'])
  const { timeoutMs, drainTimeoutMs } = shutdown
  // A drain the consumer gave is compared with the total the module will use, which is the default
  // when none was given. A default drain is not compared: it is capped to a short total when
  // options resolve, and refusing it would blame an option the consumer never set.
  const total = typeof timeoutMs === 'number' ? timeoutMs : DEFAULT_SHUTDOWN_TIMEOUT_MS
  if (typeof drainTimeoutMs === 'number' && drainTimeoutMs > total) {
    reject(
      'shutdown.drainTimeoutMs',
      'must not exceed shutdown.timeoutMs, which covers the drain and every onShutdown',
      drainTimeoutMs
    )
  }
}

/** Refuse `given`, the value of the option `option`, unless it is a non-empty string. */
function requireText(option: string, given: unknown): void {
  if (typeof given !== 'string' || given.trim() === '') {
    reject(option, 'must be a non-empty string', given)
  }
}

/** `service`, `level` and `maxEntrySizeBytes`. */
function validateCore(options: BymaxLoggerModuleOptions): void {
  const service: unknown = options.service
  if (service === undefined) {
    refuse('[BymaxLoggerModule] options.service is required')
  }
  if (!isRecord(service)) reject('service', 'must be an object', service)
  requireText('service.name', service.name)
  requireText('service.version', service.version)
  if (options.level !== undefined && !LOG_LEVEL_PRIORITY.includes(options.level)) {
    reject('level', `must be one of: ${LOG_LEVEL_PRIORITY.join(', ')}`, options.level)
  }
  const size: unknown = options.maxEntrySizeBytes
  if (size !== undefined && !Number.isFinite(size)) {
    reject('maxEntrySizeBytes', 'must be a finite number', size)
  }
  if (options.maxEntrySizeBytes !== undefined && options.maxEntrySizeBytes <= 0) {
    reject('maxEntrySizeBytes', 'must be > 0', options.maxEntrySizeBytes)
  }
  if (size !== undefined && !Number.isInteger(size)) {
    reject('maxEntrySizeBytes', 'must be an integer', size)
  }
  if (options.maxEntrySizeBytes !== undefined && options.maxEntrySizeBytes > MAX_ENTRY_SIZE_BYTES) {
    reject('maxEntrySizeBytes', `must be at most ${String(MAX_ENTRY_SIZE_BYTES)}`, size)
  }
}

/**
 * The closed sets, and an unvalidated one fails silently rather than loudly: an
 * unrecognised `resourceFormat` falls through to the nested branch, an unrecognised
 * `errorFormat` behaves as `'both'` because only `'pino'` short-circuits, and an EMPTY
 * `eventNameField` writes a field named `''` onto every structured entry. A typo in a
 * config file would ship to production looking like it worked.
 */
function validateClosedSets(options: BymaxLoggerModuleOptions): void {
  if (
    options.redactStrategy !== undefined &&
    options.redactStrategy !== 'names' &&
    options.redactStrategy !== 'paths'
  ) {
    reject('redactStrategy', "must be 'names' or 'paths'", options.redactStrategy)
  }
  if (
    options.resourceFormat !== undefined &&
    options.resourceFormat !== 'nested' &&
    options.resourceFormat !== 'flat'
  ) {
    reject('resourceFormat', "must be 'nested' or 'flat'", options.resourceFormat)
  }
  if (
    options.errorFormat !== undefined &&
    options.errorFormat !== 'pino' &&
    options.errorFormat !== 'semconv' &&
    options.errorFormat !== 'both'
  ) {
    reject('errorFormat', "must be 'pino', 'semconv' or 'both'", options.errorFormat)
  }
  // `false` is a valid value (emit nothing); a non-empty string names the field.
  // Anything else — including `''` and `true` — is a misconfiguration.
  if (
    options.eventNameField !== undefined &&
    options.eventNameField !== false &&
    (typeof options.eventNameField !== 'string' || options.eventNameField.length === 0)
  ) {
    reject('eventNameField', 'must be a non-empty string or false', options.eventNameField)
  }
}

/** Redaction and customization options: the switches, the paths, the censor and the hooks. */
function validateCustomization(options: BymaxLoggerModuleOptions): void {
  checkBoolean('isGlobal', options.isGlobal)
  checkBoolean('shouldDisableDefaultRedact', options.shouldDisableDefaultRedact)
  if (options.redactCensor !== undefined && typeof options.redactCensor !== 'string') {
    reject('redactCensor', 'must be a string', options.redactCensor)
  }
  if (options.timestamp !== undefined && typeof options.timestamp !== 'function') {
    reject('timestamp', 'must be a function', options.timestamp)
  }
  const paths: unknown = options.redactPaths
  if (paths !== undefined) {
    if (!Array.isArray(paths)) reject('redactPaths', 'must be an array of strings', paths)
    paths.forEach((entry: unknown, index) => {
      if (!isNonEmptyString(entry)) {
        reject(`redactPaths[${String(index)}]`, 'must be a non-empty string', entry, true)
      }
      if (entry.length > MAX_REDACT_PATH_LENGTH) {
        reject(
          `redactPaths[${String(index)}]`,
          `must be at most ${String(MAX_REDACT_PATH_LENGTH)} characters`,
          entry
        )
      }
    })
  }
  const serializers: unknown = options.serializers
  if (serializers !== undefined) {
    if (!isRecord(serializers)) reject('serializers', 'must be an object', serializers)
    for (const serializer of Object.values(serializers)) {
      if (typeof serializer !== 'function') {
        reject('serializers', 'must map every serializer key to a function', serializer, true)
      }
    }
  }
}

/** `errorOwnFields` and the names that `'safe'` adds to its list. */
function validateErrorFields(options: BymaxLoggerModuleOptions): void {
  const mode: unknown = options.errorOwnFields
  if (mode !== undefined && mode !== 'all' && mode !== 'safe') {
    reject('errorOwnFields', "must be 'all' or 'safe'", mode)
  }
  const names: unknown = options.errorOwnFieldNames
  if (names === undefined) return
  if (!Array.isArray(names)) reject('errorOwnFieldNames', 'must be an array of strings', names)
  names.forEach((entry: unknown, index) => {
    if (!isNonEmptyString(entry)) {
      reject(`errorOwnFieldNames[${String(index)}]`, 'must be a non-empty string', entry, true)
    }
  })
}

/** Marks a destination member that could not be read, which the registry tolerates. */
const UNREADABLE = Symbol('unreadable')

/**
 * A member of a destination, which may be a getter that throws. The registry and the
 * fan-out read `name`, `write` and the hooks under a guard and contain a failure at its
 * own stage, so the validator reads them the same way instead of aborting bootstrap.
 */
function readMember(destination: Record<string, unknown>, key: string): unknown {
  try {
    return Reflect.get(destination, key) as unknown
  } catch {
    return UNREADABLE
  }
}

/** One entry of `destinations`: it must satisfy the contract the fan-out relies on. */
function validateDestination(entry: unknown, index: number): void {
  const path = `destinations[${String(index)}]`
  if (!isRecord(entry)) {
    reject(path, 'must be an object implementing ILogDestination', entry, true)
  }
  const write = readMember(entry, 'write')
  if (write !== UNREADABLE && typeof write !== 'function') {
    reject(path, 'must have a write(payload) method')
  }
  const name = readMember(entry, 'name')
  if (name !== UNREADABLE && !isNonEmptyString(name)) {
    reject(path, 'must have a non-empty string name', name)
  }
  for (const hook of ['onInit', 'onShutdown', 'onRegistryReady']) {
    const value = readMember(entry, hook)
    if (value !== UNREADABLE && value !== undefined && typeof value !== 'function') {
      reject(`${path}.${hook}`, 'must be a function', value)
    }
  }
}

/** `destinations`: an array of objects implementing `ILogDestination`. */
function validateDestinations(options: BymaxLoggerModuleOptions): void {
  const destinations: unknown = options.destinations
  if (destinations === undefined) return
  if (!Array.isArray(destinations)) {
    reject('destinations', 'must be an array of ILogDestination', destinations)
  }
  destinations.forEach((entry: unknown, index) => validateDestination(entry, index))
}

/**
 * An optional list of regular expressions. `types.isRegExp`, not `instanceof`: a pattern built in
 * another realm (a `vm` context, a worker, a test sandbox) is a valid RegExp for which `instanceof`
 * is false.
 */
function checkRegExpList(path: string, value: unknown): void {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    reject(path, 'must be an array of RegExp', value)
  }
  value.forEach((pattern: unknown, index) => {
    if (!types.isRegExp(pattern)) {
      reject(`${path}[${String(index)}]`, 'must be a RegExp', pattern, true)
    }
  })
}

/** The `http` group. */
function validateHttp(options: BymaxLoggerModuleOptions): void {
  const http = checkGroup('http', options.http)
  if (http === undefined) return
  checkBoolean('http.isEnabled', http['isEnabled'])
  checkBoolean('http.shouldCaptureExceptions', http['shouldCaptureExceptions'])
  checkBoolean('http.shouldGenerateRequestId', http['shouldGenerateRequestId'])
  checkRegExpList('http.excludePaths', http['excludePaths'])
  checkRegExpList('http.secretPathSegments', http['secretPathSegments'])
  const tenantIdHeader = http['tenantIdHeader']
  if (
    tenantIdHeader !== undefined &&
    tenantIdHeader !== false &&
    !isNonEmptyString(tenantIdHeader)
  ) {
    reject('http.tenantIdHeader', 'must be a non-empty string or false', tenantIdHeader)
  }
  const tenantIdResolver = http['tenantIdResolver']
  if (tenantIdResolver !== undefined && typeof tenantIdResolver !== 'function') {
    reject('http.tenantIdResolver', 'must be a function', tenantIdResolver)
  }
}

/** The `otel` group. */
function validateOtel(options: BymaxLoggerModuleOptions): void {
  const otel = checkGroup('otel', options.otel)
  if (otel === undefined) return
  checkBoolean('otel.shouldAutoInjectTraceContext', otel['shouldAutoInjectTraceContext'])
  const format = otel['fieldFormat']
  if (format !== undefined && format !== 'camelCase' && format !== 'snake_case') {
    reject('otel.fieldFormat', "must be 'camelCase' or 'snake_case'", format)
  }
  checkNonEmptyString('otel.traceIdField', otel['traceIdField'])
  checkNonEmptyString('otel.spanIdField', otel['spanIdField'])
  checkNonEmptyString('otel.traceFlagsField', otel['traceFlagsField'])
}

/**
 * Validate the synchronous module options at bootstrap.
 *
 * Throws with actionable English error messages prefixed by
 * `[BymaxLoggerModule]` so consumers can grep for them.
 *
 * @param given — Options passed to `BymaxLoggerModule.forRoot()`.
 * @throws Error when `service` / `service.name` / `service.version` is missing
 *   or empty (after `trim()`).
 * @throws Error when `level` is set to a value outside the Pino LogLevel set.
 * @throws Error when `maxEntrySizeBytes` is not a finite whole number greater than zero.
 * @throws Error when a closed-set option (`redactStrategy`, `resourceFormat`,
 *   `errorFormat`, `eventNameField`, `otel.fieldFormat`) holds an unknown value.
 * @throws Error when a switch is not a boolean, a hook or serializer is not a
 *   function, a path or header name is not a non-empty string, `excludePaths` is
 *   not an array of `RegExp`, a group (`http`, `otel`) is not an object, or a
 *   `destinations` entry does not satisfy `ILogDestination`.
 */
export function validateOptions(given: BymaxLoggerModuleOptions): void {
  const options = dropUnsetOptions(given)
  validateCore(options)
  validateClosedSets(options)
  validateCustomization(options)
  validateErrorFields(options)
  validateDestinations(options)
  validateLifecycle(options)
  validateQueue(options)
  validateStringLimit(options)
  validateHttp(options)
  validateOtel(options)
}
