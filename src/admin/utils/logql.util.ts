/**
 * Builds the pieces of a LogQL query from validated parameters.
 *
 * Layer: admin, utils. A caller's value reaches the query only through {@link quote}, after
 * {@link regexEscape} where the position reads a regular expression, so it cannot add a matcher, a
 * pipeline stage or a second query. Label and field names are constants of this module.
 */
import { LOKI_LEVEL_LABEL, LOKI_SERVICE_LABEL } from '../../shared/constants/loki-labels.constants'
import { ADMIN_LIMITS } from '../admin.constants'
import {
  InvalidLogQueryException,
  LogQueryLimitExceededException
} from '../errors/log-query.errors'
import type { ResolvedLoggerAdminOptions } from '../interfaces/admin-options.interface'
import type { LogQueryParams, LogQueryTime } from '../types/log-query.types'

/** The filters of a query, each already named in {@link LogQueryParams}. */
export type LogQueryFilters = Pick<
  LogQueryParams,
  'levels' | 'services' | 'contains' | 'traceId' | 'requestId' | 'errorType'
>

const TRACE_ID = /^[0-9a-f]{32}$/

/** The parser stage that reads the class name of an error, in either shape the logger writes. */
export const ERROR_TYPE_FIELDS = 'q_error="[\\"error.type\\"]", q_err="err.type"'

/** True when the text holds a control character, found by code and not by pattern. */
export function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/** A value of a filter: 1 to 256 characters, no control character. */
export function checkValue(value: unknown, parameter: string): string {
  if (typeof value !== 'string' || value === '' || hasControlCharacter(value)) {
    throw new InvalidLogQueryException(parameter)
  }
  if (value.length > ADMIN_LIMITS.maxFilterValueLength) {
    throw new LogQueryLimitExceededException(parameter)
  }
  return value
}

/** A LogQL string literal. Backslash and quote are the only characters the literal gives meaning. */
export function quote(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/** The text as a regular expression that matches it and nothing else. */
export function regexEscape(value: string): string {
  return value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
}

/** A label matcher that accepts any of a list of values. */
function anyOf(label: string, values: unknown, parameter: string): string {
  if (!Array.isArray(values) || values.length === 0) throw new InvalidLogQueryException(parameter)
  if (values.length > ADMIN_LIMITS.maxFilterValues) {
    throw new LogQueryLimitExceededException(parameter)
  }
  const pattern = values.map((value) => regexEscape(checkValue(value, parameter))).join('|')
  return `${label}=~${quote(pattern)}`
}

/** Epoch milliseconds of a `Date` or a number; refuses anything else. */
export function toMillis(value: LogQueryTime, parameter: string): number {
  const ms = value instanceof Date ? value.getTime() : value
  if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) {
    throw new InvalidLogQueryException(parameter)
  }
  return ms
}

/** The window of a call, in milliseconds, within the configured bound. */
export function checkWindow(
  from: LogQueryTime,
  to: LogQueryTime,
  maxWindowMs: number
): { fromMs: number; toMs: number } {
  const fromMs = toMillis(from, 'from')
  const toMs = toMillis(to, 'to')
  if (toMs <= fromMs) throw new InvalidLogQueryException('to')
  if (toMs - fromMs > maxWindowMs) throw new LogQueryLimitExceededException('to')
  return { fromMs, toMs }
}

/** Nanoseconds since the epoch of epoch milliseconds. */
export function nanos(ms: number): bigint {
  return BigInt(ms) * 1_000_000n
}

/** The stream selector: the host's fixed matchers first, then the caller's levels and services. */
export function buildSelector(
  options: ResolvedLoggerAdminOptions,
  params: Pick<LogQueryFilters, 'levels' | 'services'>
): string {
  const matchers = Object.entries(options.selector).map(
    ([name, value]) => `${name}=${quote(value)}`
  )
  if (matchers.length === 0) matchers.push(`${LOKI_SERVICE_LABEL}=~".+"`)
  if (params.levels !== undefined) {
    matchers.push(anyOf(LOKI_LEVEL_LABEL, params.levels, 'levels'))
  }
  if (params.services !== undefined) {
    matchers.push(anyOf(LOKI_SERVICE_LABEL, params.services, 'services'))
  }
  return `{${matchers.join(',')}}`
}

/** The fields to read from each line and the conditions on them. */
function fieldFilters(params: LogQueryFilters): { fields: string[]; conditions: string[] } {
  const fields: string[] = []
  const conditions: string[] = []
  if (params.traceId !== undefined) {
    if (typeof params.traceId !== 'string' || !TRACE_ID.test(params.traceId)) {
      throw new InvalidLogQueryException('traceId')
    }
    fields.push('q_trace="trace_id"')
    conditions.push(`q_trace=${quote(params.traceId)}`)
  }
  if (params.requestId !== undefined) {
    fields.push('q_request="requestId"')
    conditions.push(`q_request=${quote(checkValue(params.requestId, 'requestId'))}`)
  }
  if (params.errorType !== undefined) {
    const value = quote(checkValue(params.errorType, 'errorType'))
    fields.push(ERROR_TYPE_FIELDS)
    conditions.push(`q_error=${value} or q_err=${value}`)
  }
  return { fields, conditions }
}

/** The whole query of a read: the selector, the line filter and the field filters. */
export function buildQuery(options: ResolvedLoggerAdminOptions, params: LogQueryFilters): string {
  const stages = [buildSelector(options, params)]
  if (params.contains !== undefined) {
    stages.push(`|~ ${quote(`(?i)${regexEscape(checkValue(params.contains, 'contains'))}`)}`)
  }
  const { fields, conditions } = fieldFilters(params)
  if (fields.length > 0) {
    stages.push(`| json ${fields.join(', ')}`, '| __error__=""')
    stages.push(...conditions.map((condition) => `| ${condition}`))
  }
  return stages.join(' ')
}
