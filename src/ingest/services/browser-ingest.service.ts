/**
 * Takes a batch of browser reports and logs what of it passes.
 *
 * Layer: ingest, services. The checks run cheapest first, so a request refused by one costs none of
 * the work of the next: content type, origin, batches of the client, size, parse, schema, reports
 * of the client, and then, for each report, age, sampling, repetition and the ceiling of the
 * process.
 */
import { randomBytes } from 'node:crypto'

import { Inject, Injectable } from '@nestjs/common'

import {
  LogContextService,
  LOGGER_OPTIONS_TOKEN,
  PinoLoggerService,
  RESERVED_LOG_KEYS
} from '@bymax-one/nest-logger'
import type {
  BrowserIngestOutcome,
  BrowserReportOutcome,
  ClientReport,
  ResolvedBymaxLoggerModuleOptions,
  WebVitalName,
  WebVitalRating
} from '@bymax-one/nest-logger'
import { LOGGER_BROWSER_INGEST_TALLY_TOKEN } from '@bymax-one/nest-logger/shared'
import type { IBrowserIngestTally } from '@bymax-one/nest-logger/shared'

import {
  BYMAX_LOGGER_INGEST_OPTIONS,
  INGEST_LIMITS,
  WEB_VITAL_THRESHOLDS
} from '../ingest.constants'
import type { ResolvedLoggerIngestOptions } from '../interfaces/ingest-options.interface'
import type {
  BrowserIngestAdmission,
  BrowserIngestCaller,
  BrowserIngestClient,
  BrowserIngestInput,
  BrowserIngestResult
} from '../interfaces/ingest.interface'
import type {
  BrowserIngestLimitRequest,
  IBrowserIngestLimiter
} from '../interfaces/limiter.interface'
import { clientKey } from '../utils/client-key'
import { LruMap } from '../utils/lru-map'
import { isAllowedOrigin, isReadableMediaType } from '../utils/request-checks'
import { readBatch } from '../validation/validate-batch'
import { DuplicateTracker } from './duplicate-tracker'
import { InMemoryIngestLimiter } from './in-memory-limiter'
import { ReportWriter } from './report-writer'
import type { ReportContext } from './report-writer'

/** The fields of the request context that say who acted. The ingest takes both from its caller. */
const IDENTITY_KEYS: ReadonlySet<string> = new Set(['userId', 'tenantId'])

/** How long a refused client should wait when the limiter gives no time. */
const DEFAULT_RETRY_SECONDS = 60

/** The parsed body, or `undefined` when text or bytes do not parse. */
function parsed(body: unknown): { value: unknown; bytes: number } {
  if (typeof body !== 'string' && !(body instanceof Uint8Array)) return { value: body, bytes: 0 }
  const text = Buffer.from(body as string).toString('utf8')
  const bytes = Buffer.byteLength(body)
  try {
    return { value: JSON.parse(text) as unknown, bytes }
  } catch {
    return { value: undefined, bytes }
  }
}

function rating(name: WebVitalName, value: number): WebVitalRating {
  const [good, fair] = WEB_VITAL_THRESHOLDS[name]
  if (value <= good) return 'good'
  return value <= fair ? 'needs_improvement' : 'poor'
}

/** The ingest of browser reports. */
@Injectable()
export class BrowserIngestService {
  private readonly secret: Uint8Array
  private readonly limiter: IBrowserIngestLimiter
  private readonly writer: ReportWriter
  private readonly duplicates: DuplicateTracker
  private readonly warned = new LruMap<number>(INGEST_LIMITS.clientKeys)
  private lastWarning = -Infinity
  private readonly second = { start: -Infinity, count: 0 }

  constructor(
    @Inject(BYMAX_LOGGER_INGEST_OPTIONS) private readonly options: ResolvedLoggerIngestOptions,
    @Inject(PinoLoggerService) private readonly logger: PinoLoggerService,
    @Inject(LOGGER_OPTIONS_TOKEN) loggerOptions: ResolvedBymaxLoggerModuleOptions,
    @Inject(LOGGER_BROWSER_INGEST_TALLY_TOKEN) private readonly tally: IBrowserIngestTally,
    @Inject(LogContextService) private readonly context: LogContextService
  ) {
    this.secret = options.clientKeySecret ?? randomBytes(32)
    this.limiter = options.limiter ?? new InMemoryIngestLimiter()
    this.writer = new ReportWriter(logger, loggerOptions.redactCensor)
    this.duplicates = new DuplicateTracker(
      options.duplicateWindowSeconds,
      options.maxDuplicatesPerWindow
    )
  }

  /**
   * Handles one request. It refuses and drops rather than throw.
   *
   * @param input - The request, with the body read or parsed.
   * @returns What became of it.
   */
  async ingest(input: BrowserIngestInput): Promise<BrowserIngestResult> {
    const admission = await this.admit(input.client, input.contentType)
    if ('outcome' in admission) return admission
    return this.receive(admission, input.body, input.bodyBytes, input.caller)
  }

  /**
   * The first half of {@link ingest}: the checks that need no body. A route that reads the body
   * itself calls this first, so a refused request is never read.
   *
   * @returns The refusal, or what {@link receive} needs.
   */
  async admit(
    client: BrowserIngestClient,
    contentType: string | undefined
  ): Promise<BrowserIngestAdmission | BrowserIngestResult> {
    const key = clientKey(client.ip, this.secret)
    if (!isReadableMediaType(contentType)) return this.refuse(key, 'unsupported_media_type')
    if (!isAllowedOrigin(client, this.options.allowedOrigins)) {
      return this.refuse(key, 'origin_refused')
    }
    const wait = await this.spend(key, 'batches', 1, this.options.batchesPerMinute)
    if (wait !== undefined) return this.refuse(key, 'rate_limited', wait)
    return { clientKey: key, userAgent: client.userAgent }
  }

  /** The second half of {@link ingest}, for a request {@link admit} let through. */
  async receive(
    admission: BrowserIngestAdmission,
    body: unknown,
    bodyBytes: number,
    caller?: BrowserIngestCaller
  ): Promise<BrowserIngestResult> {
    const { clientKey: key } = admission
    if (!this.isWithinSize(bodyBytes)) return this.refuse(key, 'too_large')
    const { value, bytes } = parsed(body)
    if (!this.isWithinSize(bytes)) return this.refuse(key, 'too_large')
    const batch = readBatch(value, this.options.maxReportsPerBatch)
    if (batch === undefined) return this.refuse(key, 'invalid')
    const wait = await this.spend(
      key,
      'reports',
      batch.reports.length,
      this.options.reportsPerMinute
    )
    if (wait !== undefined) return this.refuse(key, 'rate_limited', wait)

    const context: ReportContext = { batch, userAgent: admission.userAgent, caller }
    let accepted = 0
    for (const report of batch.reports) {
      const outcome = this.handle(report, key, context)
      this.tally.countReport(report.kind, outcome)
      if (outcome === 'accepted') accepted += 1
    }
    this.tally.countBatch('accepted')
    return { outcome: 'accepted', accepted, dropped: batch.reports.length - accepted }
  }

  private isWithinSize(bytes: number): boolean {
    return bytes >= 0 && bytes <= this.options.maxBodyBytes
  }

  private handle(report: ClientReport, key: string, context: ReportContext): BrowserReportOutcome {
    if (report.kind === 'web_vital') {
      this.tally.countVital(report.name, rating(report.name, report.value))
    }
    const age = Date.now() - Date.parse(report.occurredAt)
    if (age > INGEST_LIMITS.maxAgeMs || -age > INGEST_LIMITS.maxAheadMs) return 'stale'
    if (!(this.options.random() < this.options.sampleRates[report.kind])) return 'sampled_out'
    if (report.kind === 'error' && this.duplicates.isExcess(key, context.batch.release, report)) {
      return 'duplicate'
    }
    if (!this.takeFromCeiling()) return 'overloaded'
    this.unattributed(() => {
      this.writer.write(report, context)
    })
    return 'accepted'
  }

  private takeFromCeiling(): boolean {
    const now = Date.now()
    if (now - this.second.start >= 1000) {
      this.second.start = now
      this.second.count = 0
    }
    if (this.second.count >= this.options.maxReportsPerSecond) return false
    this.second.count += 1
    return true
  }

  /** The seconds to wait when the budget refuses, or `undefined`. A failing limiter refuses. */
  private async spend(
    key: string,
    bucket: BrowserIngestLimitRequest['bucket'],
    cost: number,
    limit: number
  ): Promise<number | undefined> {
    try {
      const decision = await this.limiter.consume({
        clientKey: key,
        bucket,
        cost,
        limit,
        windowSeconds: 60
      })
      if (decision.allowed === true) return undefined
      const seconds = Math.ceil(Number(decision.retryAfterSeconds))
      return seconds >= 1 && Number.isFinite(seconds) ? seconds : DEFAULT_RETRY_SECONDS
    } catch {
      return DEFAULT_RETRY_SECONDS
    }
  }

  private refuse(
    key: string,
    outcome: BrowserIngestOutcome,
    retryAfterSeconds?: number
  ): BrowserIngestResult {
    this.tally.countBatch(outcome)
    this.warn(key, outcome)
    return {
      outcome,
      accepted: 0,
      dropped: 0,
      ...(retryAfterSeconds !== undefined && { retryAfterSeconds })
    }
  }

  /** Warns of a refusal, seldom: once a minute for a client and once a second for the process. */
  private warn(key: string, outcome: BrowserIngestOutcome): void {
    const now = Date.now()
    const last = this.warned.get(key) ?? -Infinity
    if (
      now - last < INGEST_LIMITS.refusalQuietMs ||
      now - this.lastWarning < INGEST_LIMITS.refusalProcessQuietMs
    ) {
      return
    }
    this.warned.set(key, now)
    this.lastWarning = now
    this.unattributed(() => {
      this.logger.warnStructured(
        RESERVED_LOG_KEYS.BROWSER_INGEST_REFUSED,
        'Browser report batch refused',
        undefined,
        { browser: { outcome } }
      )
    })
  }

  /**
   * Logs outside the identity of the request. The context's tenant can come from a header the
   * browser sets, and it would take the place of the caller's.
   */
  private unattributed(log: () => void): void {
    const fields = Object.entries(this.context.getStore() ?? {})
    this.context.run(Object.fromEntries(fields.filter(([key]) => !IDENTITY_KEYS.has(key))), log)
  }
}
