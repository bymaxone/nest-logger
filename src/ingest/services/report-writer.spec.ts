/**
 * A token planted in every text a browser sends, at and across the field's limit.
 *
 * Layer: server, ingest services. The tables are typed by the report types, so a field added to one of
 * them does not type-check until it has a row here.
 */
import type {
  ClientContractViolationReport,
  ClientErrorReport,
  ClientReportBatch,
  ClientWebVitalReport
} from '@bymax-one/nest-logger'
import type { PinoLoggerService } from '@bymax-one/nest-logger'

import {
  batch,
  errorReport,
  harness,
  request,
  violationReport,
  vitalReport
} from '../__tests__/ingest.fixtures'
import { INGEST_LIMITS } from '../ingest.constants'
import { ReportWriter } from './report-writer'

const HEADER = 'eyJhbGciOiJIUzI1NiJ9'
const PAYLOAD = 'eyJzdWIiOiJ1c2VyIn0'
const JWT = [HEADER, PAYLOAD, 'c2lnbmF0dXJlLXZhbHVl'].join('.')

/** `written`: the field reaches the entry as text. `never`: a rule refuses it or leaves it out. */
interface Field {
  readonly limit: number
  readonly fate: 'written' | 'never'
  readonly prefix?: string
}

const written = (limit: number, prefix = ''): Field => ({ limit, fate: 'written', prefix })
const never: Field = { limit: 64, fate: 'never' }

const COMMON = {
  kind: never,
  occurredAt: never,
  route: written(INGEST_LIMITS.routeLength, '/')
}

const ERROR_FIELDS: Record<keyof ClientErrorReport, Field> = {
  ...COMMON,
  requestId: written(256),
  traceId: never,
  name: written(INGEST_LIMITS.errorNameLength),
  message: written(INGEST_LIMITS.errorMessageLength),
  stack: written(INGEST_LIMITS.stackLength),
  handled: never
}

const VIOLATION_FIELDS: Record<keyof ClientContractViolationReport, Field> = {
  ...COMMON,
  requestId: written(256),
  traceId: never,
  method: never,
  endpoint: written(INGEST_LIMITS.endpointLength, '/'),
  status: never,
  problem: never,
  pointer: written(INGEST_LIMITS.pointerLength, '/'),
  expected: written(INGEST_LIMITS.typeNameLength),
  received: written(INGEST_LIMITS.typeNameLength)
}

const VITAL_FIELDS: Record<keyof ClientWebVitalReport, Field> = {
  ...COMMON,
  name: never,
  value: never,
  navigationType: never
}

type BatchText = Exclude<keyof ClientReportBatch, 'v' | 'reports'> | 'userAgent'

const BATCH_FIELDS: Record<BatchText, Field> = {
  release: written(INGEST_LIMITS.releaseLength),
  app: written(INGEST_LIMITS.releaseLength),
  userAgent: written(INGEST_LIMITS.userAgentLength)
}

/** The token after a filler, ending at the limit, or with its second dot past it. */
function plant({ limit, prefix = '' }: Field, across: boolean): string {
  const at = limit - (across ? 30 : JWT.length)
  return `${prefix}${'-'.repeat(at - prefix.length)}${JWT}`
}

const rows = (
  [
    ['error', ERROR_FIELDS, errorReport],
    ['violation', VIOLATION_FIELDS, violationReport],
    ['vital', VITAL_FIELDS, vitalReport],
    ['batch', BATCH_FIELDS, errorReport]
  ] as const
).flatMap(([owner, fields, report]) =>
  Object.entries(fields).map(([name, field]) => [owner, name, field, report] as const)
)

/** Ingests one report with `value` in the field, and answers what a destination received. */
async function received(
  owner: string,
  name: string,
  report: (fields?: Record<string, unknown>) => Record<string, unknown>,
  value: string
): Promise<string> {
  const { ref, service, capture } = await harness({ sampleRates: { web_vital: 1 } })
  const body =
    owner !== 'batch'
      ? batch(report({ [name]: value }))
      : { ...batch(report()), ...(name !== 'userAgent' && { [name]: value }) }
  const input = request(body)
  const userAgent = name === 'userAgent' ? value : input.client.userAgent
  await service.ingest({ ...input, client: { ...input.client, userAgent } })
  await ref.close()
  return capture.bytes
}

describe('what a destination receives of a token in a report', () => {
  // Every text field is scrubbed whole before anything cuts it.
  it.each(rows)('10: holds no token from %s.%s', async (owner, name, field, report) => {
    for (const across of [false, true]) {
      const bytes = await received(owner, name, report, plant(field, across))

      expect(bytes).not.toContain(HEADER)
      expect(bytes).not.toContain(PAYLOAD)
    }
  })

  it('10: holds no token whose header has a blank after its brace', async () => {
    const spaced = Buffer.from('{ "alg": "HS256", "typ": "JWT" }').toString('base64url')
    const token = [spaced, PAYLOAD, 'c2lnbmF0dXJlLXZhbHVl'].join('.')

    const bytes = await received('error', 'message', errorReport, `failed with ${token}`)

    expect(bytes).not.toContain(spaced)
    expect(bytes).not.toContain(PAYLOAD)
    expect(bytes).toContain('failed with [REDACTED]')
  })

  // Without this, a field refused by mistake would pass the case above for the wrong reason.
  it.each(rows.filter(([, , field]) => field.fate === 'written'))(
    '10: writes %s.%s with the token censored',
    async (owner, name, field, report) => {
      const bytes = await received(owner, name, report, plant(field, false))

      expect(bytes).toContain('[REDACTED]')
    }
  )
})

describe('what a report does not carry', () => {
  it('names no status and no tenant, and words a handled error as an unhandled one', () => {
    const warnStructured = jest.fn()
    const writer = new ReportWriter({ warnStructured } as unknown as PinoLoggerService, '[X]')
    const context = {
      batch: { v: 1 as const, release: '1', reports: [] },
      userAgent: undefined,
      caller: undefined
    }

    writer.write(violationReport() as unknown as ClientContractViolationReport, context)
    writer.write(errorReport({ handled: true }) as unknown as ClientErrorReport, context)

    const [violation, handled] = warnStructured.mock.calls as [unknown, string, unknown, object][]
    expect(Object.keys(violation?.[3] ?? {})).toEqual(['browser'])
    expect((violation?.[3] as { browser: object }).browser).not.toHaveProperty('status')
    expect(handled?.[1]).toBe('Browser error reported')
  })
})
