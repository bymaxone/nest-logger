/**
 * What the ingest specs share: a destination that keeps the bytes it receives, the service wired
 * to the real logger, and reports that pass the schema.
 *
 * Layer: ingest, tests.
 */
import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'

import { BymaxLoggerModule } from '@bymax-one/nest-logger'
import type { ILogDestination } from '@bymax-one/nest-logger'
import { LOGGER_BROWSER_INGEST_TALLY_TOKEN } from '@bymax-one/nest-logger/shared'
import type { IBrowserIngestTally } from '@bymax-one/nest-logger/shared'

import { BymaxLoggerIngestModule } from '../bymax-logger-ingest.module'
import type { BymaxLoggerIngestModuleOptions } from '../interfaces/ingest-options.interface'
import type { BrowserIngestInput } from '../interfaces/ingest.interface'
import { BrowserIngestService } from '../services/browser-ingest.service'

export const RELEASE = '2.4.0'

/** Keeps every line as written. */
export class CaptureDestination implements ILogDestination {
  readonly name = 'capture'
  readonly lines: string[] = []

  write(payload: string): void {
    this.lines.push(payload)
  }

  /** The entries under `logKey`. */
  entries(logKey: string): Record<string, unknown>[] {
    return this.lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry['logKey'] === logKey)
  }

  get bytes(): string {
    return this.lines.join('')
  }
}

export interface Harness {
  readonly ref: TestingModule
  readonly service: BrowserIngestService
  readonly tally: IBrowserIngestTally
  readonly capture: CaptureDestination
}

export async function harness(options: BymaxLoggerIngestModuleOptions = {}): Promise<Harness> {
  const capture = new CaptureDestination()
  const ref = await Test.createTestingModule({
    imports: [
      BymaxLoggerModule.forRoot({
        service: { name: 'ingest-spec', version: '1.0.0' },
        destinations: [capture]
      }),
      BymaxLoggerIngestModule.forRoot(options)
    ]
  }).compile()
  await ref.init()
  return {
    ref,
    service: ref.get(BrowserIngestService),
    tally: ref.get(LOGGER_BROWSER_INGEST_TALLY_TOKEN, { strict: false }),
    capture
  }
}

export function errorReport(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'error',
    occurredAt: new Date().toISOString(),
    route: '/sign-in',
    name: 'TypeError',
    message: 'x is undefined',
    handled: false,
    ...fields
  }
}

export function violationReport(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'contract_violation',
    occurredAt: new Date().toISOString(),
    route: '/orders/:id',
    method: 'GET',
    endpoint: '/api/orders/:id',
    problem: 'missing_field',
    ...fields
  }
}

export function vitalReport(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'web_vital',
    occurredAt: new Date().toISOString(),
    route: '/',
    name: 'LCP',
    value: 1200,
    ...fields
  }
}

export function batch(...reports: Record<string, unknown>[]): Record<string, unknown> {
  return { v: 1, release: RELEASE, reports }
}

/** A request from the application's own origin carrying `body`. */
export function request(
  body: unknown,
  overrides: Partial<BrowserIngestInput> & { ip?: string } = {}
): BrowserIngestInput {
  const { ip = '203.0.113.7', ...rest } = overrides
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    body: text,
    bodyBytes: Buffer.byteLength(text),
    contentType: 'application/json',
    client: {
      ip,
      userAgent: 'spec-agent',
      origin: undefined,
      secFetchSite: undefined,
      host: 'app.example'
    },
    ...rest
  }
}
