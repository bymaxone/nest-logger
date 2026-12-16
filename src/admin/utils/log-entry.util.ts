/**
 * Turns one stored line and its stream labels into a {@link LogQueryEntry}.
 *
 * Layer: admin, utils. Only the members named here leave the surface: a member of a line that the
 * entry has no place for is not returned. The client address is masked and the request target loses
 * its query, fragment and user info, whatever the line holds.
 */
import { redactUrlTarget } from '../../server/utils/url-target.util'
import {
  LOKI_DEPLOYMENT_LABEL,
  LOKI_LEVEL_LABEL,
  LOKI_LEVEL_UNKNOWN,
  LOKI_LEVEL_UNPARSED,
  LOKI_SERVICE_LABEL
} from '../../shared/constants/loki-labels.constants'
import type { LogQueryEntry } from '../types/log-query.types'
import { readEventName } from './event-name.util'
import { maskAddress } from './mask-ip.util'

type Fields = Readonly<Record<string, unknown>>

/** The value when it is an object with members, otherwise an empty one. */
function record(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : {}
}

/** An own member of a parsed line. */
function own(fields: Fields, name: string): unknown {
  return Object.hasOwn(fields, name) ? fields[name] : undefined
}

/** The first candidate that is a non-empty string. */
function text(...candidates: unknown[]): string | undefined {
  return candidates.find((value): value is string => typeof value === 'string' && value !== '')
}

/** The first candidate that is a finite number. */
function count(...candidates: unknown[]): number | undefined {
  return candidates.find((value): value is number => Number.isFinite(value))
}

/** The line as a JSON object, or `undefined` when it is not one. */
function parseLine(line: string): Fields | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Fields)
      : undefined
  } catch {
    return undefined
  }
}

/** The members of the request and of the error a line describes. */
function details(
  line: Fields,
  eventField: string | undefined
): Record<string, string | number | undefined> {
  const req = record(own(line, 'req'))
  const error = record(own(line, 'err'))
  const url = text(own(line, 'url'), own(req, 'url'))
  const ip = text(own(line, 'ip'), own(req, 'remoteAddress'), own(req, 'ip'))
  return {
    context: text(own(line, 'context')),
    trace_id: text(own(line, 'trace_id')),
    span_id: text(own(line, 'span_id')),
    trace_flags: text(own(line, 'trace_flags')),
    requestId: text(own(line, 'requestId')),
    method: text(own(line, 'method'), own(req, 'method')),
    url: url === undefined ? undefined : redactUrlTarget(url),
    statusCode: count(own(line, 'statusCode'), own(line, 'status')),
    duration: count(own(line, 'duration')),
    ip: ip === undefined ? undefined : maskAddress(ip),
    userAgent: text(own(line, 'userAgent')),
    errorType: text(own(line, 'error.type'), own(error, 'type'), own(line, 'exception.type')),
    errorMessage: text(own(error, 'message'), own(line, 'exception.message')),
    event: eventField === undefined ? undefined : readEventName(own(line, eventField))
  }
}

/** The service and environment, from the stream labels first and then from the line. */
function resource(
  labels: Readonly<Record<string, string>>,
  line: Fields
): { service: string; deployment?: string } {
  const service = text(
    own(labels, LOKI_SERVICE_LABEL),
    own(record(own(line, 'service')), 'name'),
    own(line, 'service.name')
  )
  const deployment = text(
    own(labels, LOKI_DEPLOYMENT_LABEL),
    own(record(own(record(own(line, 'deployment')), 'environment')), 'name'),
    own(line, 'deployment.environment.name')
  )
  return { service: service ?? '', ...(deployment === undefined ? {} : { deployment }) }
}

/**
 * The entry of one stored line.
 *
 * @param timestampNs - The store's timestamp, in nanoseconds.
 * @param line - The line as stored.
 * @param labels - The labels of its stream.
 * @param eventField - The line field that holds the event name; none when event names are off.
 * @returns The entry, with only the members the line carries.
 */
export function toLogEntry(
  timestampNs: string,
  line: string,
  labels: Readonly<Record<string, string>>,
  eventField?: string
): LogQueryEntry {
  const parsed = parseLine(line)
  const fields = parsed ?? {}
  const label = text(own(labels, LOKI_LEVEL_LABEL))
  const fallback = parsed === undefined ? LOKI_LEVEL_UNPARSED : LOKI_LEVEL_UNKNOWN
  const present = Object.fromEntries(
    Object.entries(details(fields, eventField)).filter(([, value]) => value !== undefined)
  )
  return {
    timestampNs,
    time: new Date(Number(BigInt(timestampNs) / 1_000_000n)).toISOString(),
    level: label ?? text(own(fields, 'level')) ?? fallback,
    msg: parsed === undefined ? line : (text(own(fields, 'msg')) ?? ''),
    ...resource(labels, fields),
    ...present,
    isLevelIndexed: label !== undefined
  }
}
