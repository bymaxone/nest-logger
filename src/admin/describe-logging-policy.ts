/**
 * Says what the logging options hide and which requests they leave out, for an operator screen.
 *
 * Layer: admin. It reads the options only: no logger, no store and no request is involved.
 */
import {
  DEFAULT_EXCLUDE_PATHS,
  DEFAULT_HTTP_ENABLED
} from '../server/constants/default-http.constants'
import { REDACT_COMMON_FIELDS } from '../server/constants/default-redact-paths.constants'
import type { BymaxLoggerModuleOptions } from '../server/interfaces/logger-module-options.interface'

/** What the logger is configured to redact and to leave out. Names and patterns, never values. */
export interface LoggingPolicy {
  /** Key names the default redaction censors at any depth; empty when it is turned off. */
  redactedKeys: readonly string[]
  /** The application's own `redactPaths`. */
  redactedPaths: readonly string[]
  /** Whether the HTTP interceptor and filter are mounted by the module. */
  isHttpLoggingEnabled: boolean
  /** Request paths left out of HTTP logging, each as its regular expression is written. */
  excludedPathPatterns: readonly string[]
}

/**
 * The redaction and HTTP logging policy of a set of module options, with their defaults applied.
 *
 * @param options - The options given to `BymaxLoggerModule.forRoot()`, which validates them; this
 *   function does not.
 * @returns The policy.
 */
export function describeLoggingPolicy(options: BymaxLoggerModuleOptions): LoggingPolicy {
  return {
    redactedKeys: options.shouldDisableDefaultRedact === true ? [] : [...REDACT_COMMON_FIELDS],
    redactedPaths: [...(options.redactPaths ?? [])],
    isHttpLoggingEnabled: options.http?.isEnabled ?? DEFAULT_HTTP_ENABLED,
    excludedPathPatterns: (options.http?.excludePaths ?? DEFAULT_EXCLUDE_PATHS).map(String)
  }
}
