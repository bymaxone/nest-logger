/**
 * Validates the administration options once, at registration.
 *
 * Layer: admin, config. A refusal names the option and never its value, so a mistyped secret does
 * not reach a log line through the boot error.
 */
import { trimTrailingSlashes } from '../../server/utils/trim-trailing-slashes.util'
import { ADMIN_LIMITS, DEFAULT_EVENT_NAME_FIELD } from '../admin.constants'
import type {
  BymaxLoggerAdminModuleOptions,
  ResolvedLoggerAdminOptions
} from '../interfaces/admin-options.interface'

const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/

/** A line field name the reader can address by key: no quote, no backslash, no control character. */
const FIELD_NAME = /^[a-zA-Z_][a-zA-Z0-9_.]{0,63}$/

/** The error of an option that is not acceptable. */
export class InvalidLoggerAdminOptionError extends Error {
  constructor(option: string) {
    super(`BymaxLoggerAdminModule option "${option}" is not valid`)
    this.name = 'InvalidLoggerAdminOptionError'
  }
}

/** The error of an option that is refused for a reason that names the other option involved. */
function refusedFor(option: string, reason: string): InvalidLoggerAdminOptionError {
  const error = new InvalidLoggerAdminOptionError(option)
  error.message = `${error.message}: ${reason}`
  return error
}

function bounded(value: number | undefined, fallback: number, max: number, option: string): number {
  if (value === undefined) return fallback
  if (!Number.isInteger(value)) {
    throw new InvalidLoggerAdminOptionError(option)
  }
  if (value < 1 || value > max) throw new InvalidLoggerAdminOptionError(option)
  return value
}

function hasControlCharacter(text: string): boolean {
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function checkStoreUrl(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new InvalidLoggerAdminOptionError('storeUrl')
  }
  const plain = parsed.protocol === 'http:' || parsed.protocol === 'https:'
  if (
    !plain ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new InvalidLoggerAdminOptionError('storeUrl')
  }
  // Built from the parsed parts, so a bare `?` or `#` or a trailing space cannot sit before the
  // read paths.
  return `${parsed.origin}${trimTrailingSlashes(parsed.pathname)}`
}

function checkSelector(
  value: Readonly<Record<string, string>> | undefined
): Record<string, string> {
  if (value === undefined) return {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidLoggerAdminOptionError('selector')
  }
  const copy: Record<string, string> = {}
  for (const name of Object.keys(value)) {
    const item = value[name]
    if (
      !LABEL_NAME.test(name) ||
      typeof item !== 'string' ||
      item === '' ||
      item.length > ADMIN_LIMITS.maxFilterValueLength ||
      hasControlCharacter(item)
    ) {
      throw new InvalidLoggerAdminOptionError('selector')
    }
    copy[name] = item
  }
  return copy
}

function checkAuthorization(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value === '' || hasControlCharacter(value)) {
    throw new InvalidLoggerAdminOptionError('authorization')
  }
  return value
}

/** The declared retention, or `undefined` when the application declares none. */
function checkRetention(value: number | undefined): number | undefined {
  if (value === undefined) return undefined
  return bounded(value, value, ADMIN_LIMITS.maxRetentionHours, 'retentionHours')
}

/** The line field that holds the event name, or `undefined` when the logger writes none. */
function checkEventNameField(value: string | false | undefined): string | undefined {
  if (value === undefined) return DEFAULT_EVENT_NAME_FIELD
  if (value === false) return undefined
  if (typeof value !== 'string' || !FIELD_NAME.test(value)) {
    throw new InvalidLoggerAdminOptionError('eventNameField')
  }
  return value
}

/**
 * Validates the options and fills every bound.
 *
 * @param options - What the host passed.
 * @returns The options with every bound set.
 * @throws {InvalidLoggerAdminOptionError} Naming the first option that is not acceptable.
 */
export function resolveAdminOptions(
  options: BymaxLoggerAdminModuleOptions
): ResolvedLoggerAdminOptions {
  if (typeof options !== 'object' || options === null)
    throw new InvalidLoggerAdminOptionError('options')
  if (options.fetch !== undefined && typeof options.fetch !== 'function') {
    throw new InvalidLoggerAdminOptionError('fetch')
  }
  const maxWindowMs = bounded(
    options.maxWindowMs,
    ADMIN_LIMITS.maxWindowMs,
    ADMIN_LIMITS.maxWindowMs,
    'maxWindowMs'
  )
  // A step is at least `minStepMs` and divides the window: a shorter window admits none.
  if (maxWindowMs < ADMIN_LIMITS.minStepMs) {
    throw refusedFor(
      'maxWindowMs',
      `it must be at least ${ADMIN_LIMITS.minStepMs}, the smallest stepMs`
    )
  }
  return Object.freeze({
    storeUrl: checkStoreUrl(options.storeUrl),
    authorization: checkAuthorization(options.authorization),
    selector: Object.freeze(checkSelector(options.selector)),
    maxWindowMs,
    maxLimit: bounded(
      options.maxLimit,
      ADMIN_LIMITS.defaultLimit * 5,
      ADMIN_LIMITS.maxLimit,
      'maxLimit'
    ),
    timeoutMs: bounded(options.timeoutMs, ADMIN_LIMITS.timeoutMs, 120_000, 'timeoutMs'),
    maxResponseBytes: bounded(
      options.maxResponseBytes,
      ADMIN_LIMITS.maxResponseBytes,
      64 * 1024 * 1024,
      'maxResponseBytes'
    ),
    retentionHours: checkRetention(options.retentionHours),
    eventNameField: checkEventNameField(options.eventNameField),
    fetch: options.fetch,
    isGlobal: options.isGlobal === true
  })
}
