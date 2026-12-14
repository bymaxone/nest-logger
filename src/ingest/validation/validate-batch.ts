/**
 * Reads a batch against its schema.
 *
 * Layer: ingest, validation. The walk names every field and never recurses, so its cost does not
 * depend on how deep a body nests. An unknown key, a missing field or a value of the wrong type or
 * out of its rule refuses the whole batch, and nothing is coerced.
 */
import type { ClientReportBatch } from '@bymax-one/nest-logger'
import { CLIENT_REPORT_KINDS, WEB_VITAL_NAMES } from '@bymax-one/nest-logger/shared'

import { INGEST_LIMITS } from '../ingest.constants'

/** Whether a member's value is acceptable. */
type Rule = (value: unknown) => boolean

/** The rules of an object: the keys it must have and the keys it may have. */
interface Shape {
  readonly required: ReadonlyMap<string, Rule>
  readonly optional: ReadonlyMap<string, Rule>
}

const RELEASE = /^[A-Za-z0-9._+-]+$/
const INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/
/** A JSON pointer: empty, or segments where `~` is followed by `0` or `1`. */
const POINTER = /^(\/([^/~]|~[01])*)*$/

const text =
  (max: number): Rule =>
  (value) =>
    typeof value === 'string' && value.length <= max

const anyText: Rule = (value) => typeof value === 'string'

const nonEmpty =
  (max: number): Rule =>
  (value) =>
    typeof value === 'string' && value.length > 0 && value.length <= max

const oneOf =
  (values: readonly string[]): Rule =>
  (value) =>
    typeof value === 'string' && values.includes(value)

const release: Rule = (value) =>
  nonEmpty(INGEST_LIMITS.releaseLength)(value) && RELEASE.test(value as string)

/** An instant whose day exists in its month. */
const instant: Rule = (value) => {
  if (typeof value !== 'string') return false
  const match = INSTANT.exec(value)
  if (match === null) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  return (
    month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
  )
}

const route: Rule = (value) => {
  if (!nonEmpty(INGEST_LIMITS.routeLength)(value)) return false
  const path = value as string
  return path.startsWith('/') && !path.includes('?') && !path.includes('#')
}

const pointer: Rule = (value) =>
  text(INGEST_LIMITS.pointerLength)(value) && POINTER.test(value as string)

const status: Rule = (value) =>
  Number.isInteger(value) && (value as number) >= 100 && (value as number) <= 599

const vitalValue: Rule = (value) =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= INGEST_LIMITS.vitalValue

const COMMON: readonly [string, Rule][] = [
  ['kind', oneOf(CLIENT_REPORT_KINDS)],
  ['occurredAt', instant],
  ['route', route]
]

/** An identifier of the wrong value is dropped later; one of the wrong type refuses the batch. */
const CORRELATION: readonly [string, Rule][] = [
  ['requestId', anyText],
  ['traceId', anyText]
]

const SHAPES: ReadonlyMap<unknown, Shape> = new Map<unknown, Shape>([
  [
    'error',
    {
      required: new Map([
        ...COMMON,
        ['name', text(INGEST_LIMITS.errorNameLength)],
        ['message', text(INGEST_LIMITS.errorMessageLength)],
        ['handled', (value: unknown): boolean => typeof value === 'boolean']
      ]),
      // A long stack is cut, not refused: the body limit bounds it.
      optional: new Map([['stack', anyText], ...CORRELATION])
    }
  ],
  [
    'contract_violation',
    {
      required: new Map([
        ...COMMON,
        [
          'method',
          oneOf(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT'])
        ],
        ['endpoint', nonEmpty(INGEST_LIMITS.endpointLength)],
        [
          'problem',
          oneOf(['missing_field', 'unexpected_type', 'unknown_code', 'unparseable', 'other'])
        ]
      ]),
      optional: new Map([
        ['status', status],
        ['pointer', pointer],
        ['expected', text(INGEST_LIMITS.typeNameLength)],
        ['received', text(INGEST_LIMITS.typeNameLength)],
        ...CORRELATION
      ])
    }
  ],
  [
    'web_vital',
    {
      required: new Map([...COMMON, ['name', oneOf(WEB_VITAL_NAMES)], ['value', vitalValue]]),
      optional: new Map([
        ['navigationType', oneOf(['navigate', 'reload', 'back_forward', 'prerender', 'restore'])]
      ])
    }
  ]
])

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether `value` is an object that holds every required member and no member outside the shape. */
function matches(value: Record<string, unknown>, shape: Shape): boolean {
  // `Object.keys` lists an own `__proto__` from `JSON.parse`, which no shape names.
  const keys = Object.keys(value)
  return (
    [...shape.required.keys()].every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => {
      const rule = shape.required.get(key) ?? shape.optional.get(key)
      return rule !== undefined && rule(Reflect.get(value, key))
    })
  )
}

function isReport(value: unknown): boolean {
  if (!isObject(value)) return false
  const shape = SHAPES.get(value['kind'])
  return shape !== undefined && matches(value, shape)
}

/**
 * The batch a body holds.
 *
 * @param body - The parsed body.
 * @param maxReports - The most reports a batch may hold.
 * @returns The batch, or `undefined` when the body is not one.
 */
export function readBatch(body: unknown, maxReports: number): ClientReportBatch | undefined {
  const reports: Rule = (value) =>
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= maxReports &&
    (value as unknown[]).every(isReport)
  const shape: Shape = {
    required: new Map([
      ['v', (value: unknown): boolean => value === 1],
      ['release', release],
      ['reports', reports]
    ]),
    optional: new Map([['app', release]])
  }
  return isObject(body) && matches(body, shape) ? (body as unknown as ClientReportBatch) : undefined
}
