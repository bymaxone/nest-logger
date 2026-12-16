/**
 * What the reader accepts as an event name, and the LogQL that reads one.
 *
 * Layer: admin, utils. The logger derives the name from a `logKey` with no cap, so the reader does
 * not trust the line: a name outside the grammar is not returned, not counted by name and not
 * matched, and the store is asked to leave it out rather than to hand it over.
 */
import { ADMIN_LIMITS } from '../admin.constants'
import { quote } from './logql.util'

/** Dot-separated lowercase words: `payment.failed`, `order.line_item.added`. */
const EVENT_NAME_SOURCE = '[a-z0-9][a-z0-9_]*(\\.[a-z0-9_]+)*'

/** The grammar of an event name, whole-string. */
const EVENT_NAME = new RegExp(`^${EVENT_NAME_SOURCE}$`)

/** The label the event name is parsed into; never a stream label. */
export const EVENT_LABEL = 'q_event'

/** The event name of a value read from a line or a store, or `undefined` when it is not one. */
export function readEventName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  if (value.length > ADMIN_LIMITS.maxEventNameLength) return undefined
  return EVENT_NAME.test(value) ? value : undefined
}

/** The parser stage that reads the event name out of a line, with the lines that do not parse out. */
export function eventParser(field: string): string {
  return `| json ${EVENT_LABEL}=${quote(`["${field}"]`)} | __error__=""`
}

/** The stage that keeps lines whose event name is inside the grammar, length cap included. */
export function eventGrammar(): string {
  const length = `[a-z0-9][a-z0-9_.]{0,${ADMIN_LIMITS.maxEventNameLength - 1}}`
  return `| ${EVENT_LABEL}=~${quote(EVENT_NAME_SOURCE)} | ${EVENT_LABEL}=~${quote(length)}`
}
