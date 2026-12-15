/**
 * Builds a report from what a page hands over, and drops what the server would refuse.
 *
 * Layer: browser, utils. A report the server refuses fails the whole batch it travels in, and a
 * refused batch is never sent again, so everything the server checks is checked here first.
 */
import { WEB_VITAL_NAMES } from '@bymax-one/nest-logger/shared'
import type { ClientReportKind } from '@bymax-one/nest-logger/shared'

import { oneLine, plain, scrub, stack } from './clean'
import type {
  BrowserContractViolationInput,
  BrowserErrorContext,
  BrowserWebVitalInput
} from './types'

/** A report as built: members left `undefined` are dropped by `JSON.stringify`. */
export type Report = Record<string, unknown> & { readonly kind: ClientReportKind }

/** What every report carries. */
export interface Base {
  readonly occurredAt: string
  readonly route: string
}

const METHODS = 'GET HEAD POST PUT PATCH DELETE OPTIONS TRACE CONNECT'.split(' ')
const PROBLEMS = ['missing_field', 'unexpected_type', 'unknown_code', 'unparseable', 'other']
const NAVIGATIONS = ['navigate', 'reload', 'back_forward', 'prerender', 'restore']
const POINTER = /^(\/([^/~]|~[01])*)*$/

/** What a value is as text, or nothing when reading it throws. */
export function read(value: () => unknown): string {
  try {
    const read = value()
    return read === undefined || read === null ? '' : String(read)
  } catch {
    return ''
  }
}

/** The text, on one line and scrubbed, when it is one and fits, else nothing. */
function id(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 128 ? scrub(plain(value)) : undefined
}

/** A path without its query and fragment, on one line and cut. */
function path(value: string): string {
  return oneLine(value.replace(/[?#][^]*/, ''), 256)
}

/**
 * The route template of the page now: a path that starts with `/`, `/` when there is none.
 *
 * @param getRoute - What the page told the reporter to ask.
 * @returns The route.
 */
export function routeOf(getRoute: () => string): string {
  const route = path(read(getRoute))
  return route.startsWith('/') ? route : '/'
}

/** An error report from anything a page may throw. */
export function errorReport(
  error: unknown,
  context: BrowserErrorContext | undefined,
  base: Base
): Report {
  const fault = error as { name?: unknown; message?: unknown; stack?: unknown }
  const trace = read(() => fault.stack)
  return {
    kind: 'error',
    ...base,
    name: oneLine(read(() => fault.name) || 'Error', 128),
    message: oneLine(
      read(() => fault.message ?? error),
      1024
    ),
    stack: trace === '' ? undefined : stack(trace, 50, 8192),
    handled: typeof context?.handled === 'boolean' ? context.handled : true,
    requestId: id(context?.requestId),
    traceId: id(context?.traceId)
  }
}

/** A contract violation report, or nothing when the server would refuse it. */
export function contractReport(
  input: BrowserContractViolationInput,
  base: Base
): Report | undefined {
  const { method, problem, status, pointer, expected, received } = input
  const endpoint = path(input.endpoint)
  if (!METHODS.includes(method) || !PROBLEMS.includes(problem) || endpoint === '') return undefined
  if (pointer !== undefined && !POINTER.test(pointer)) return undefined
  const clean = pointer === undefined ? undefined : oneLine(pointer, 256).replace(/~$/, '')
  return {
    kind: 'contract_violation',
    ...base,
    method,
    endpoint,
    problem,
    status:
      Number.isInteger(status) && (status as number) >= 100 && (status as number) <= 599
        ? status
        : undefined,
    pointer: clean !== undefined && POINTER.test(clean) ? clean : undefined,
    expected: expected === undefined ? undefined : oneLine(expected, 64),
    received: received === undefined ? undefined : oneLine(received, 64),
    requestId: id(input.requestId),
    traceId: id(input.traceId)
  }
}

/** A web vital report, or nothing when the server would refuse it. */
export function vitalReport(
  { name, value, navigationType }: BrowserWebVitalInput,
  base: Base
): Report | undefined {
  if (
    !WEB_VITAL_NAMES.includes(name) ||
    typeof value !== 'number' ||
    !(value >= 0 && value <= 600_000)
  )
    return undefined
  return {
    kind: 'web_vital',
    ...base,
    name,
    value,
    navigationType: NAVIGATIONS.includes(navigationType as string) ? navigationType : undefined
  }
}
