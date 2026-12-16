/**
 * Read-only queries over the log store.
 *
 * Layer: admin, services. Every parameter is validated before a request is sent; the store is only
 * asked what the validated parameters describe, inside the fixed selector the host configured.
 */
import { Inject, Injectable, Logger } from '@nestjs/common'

import { LOKI_LEVEL_LABEL } from '../../shared/constants/loki-labels.constants'
import { ADMIN_LIMITS, BYMAX_LOGGER_ADMIN_OPTIONS } from '../admin.constants'
import {
  InvalidLogQueryException,
  LogEventNamesNotEnabledException,
  LogQueryLimitExceededException,
  LogStoreUnavailableException
} from '../errors/log-query.errors'
import type { ResolvedLoggerAdminOptions } from '../interfaces/admin-options.interface'
import type {
  LogCountParams,
  LogEventCounts,
  LogEventParams,
  LogFacets,
  LogLevelCounts,
  LogLevelSeries,
  LogOverTimeParams,
  LogQueryConfig,
  LogQueryPage,
  LogQueryParams,
  LogWindowParams
} from '../types/log-query.types'
import { EVENT_LABEL, eventGrammar, eventParser } from '../utils/event-name.util'
import { toLogEntry } from '../utils/log-entry.util'
import { labelValues, metricValues, readSeries, toLevelCounts } from '../utils/log-metric.util'
import { cutPage, readCursor, readRows, sortRows, type LogRow } from '../utils/log-page.util'
import { toEventCounts, toLevelSeries } from '../utils/log-series.util'
import {
  buildQuery,
  buildSelector,
  bucketGrid,
  checkStep,
  checkWindow,
  ERROR_TYPE_FIELDS,
  nanos,
  type LogQueryFilters
} from '../utils/logql.util'
import { StoreClient, StoreStatusError, type StorePath } from './store-client'

/** How far back the readiness probe looks. */
const PROBE_WINDOW_MS = 60_000

/** The least time between two warnings about dropped rows, so a store cannot raise one a request. */
const DROP_WARNING_INTERVAL_MS = 60_000

/** The rows of one range request that can be given. */
interface RangeRows {
  readonly rows: LogRow[]
  /** The store sent as many rows as were asked for, so it may hold more. */
  readonly isFull: boolean
}

/** How many rows a range answer holds, readable or not; for an answer `readRows` accepted. */
function countRows(body: unknown): number {
  const { result } = (body as { data: { result: { values: unknown[] }[] } }).data
  return result.reduce((total, stream) => total + stream.values.length, 0)
}

/** The filters of a count; `levels` is not one, since a count is by level. */
function countFilters(params: LogCountParams): LogQueryFilters {
  const { services, contains, traceId, requestId, errorType, tenantId } = params
  // Named one by one so that `levels` is never a filter of a count by level. The builder reads an
  // `undefined` filter as an absent one, which is what the assertion states.
  return { services, contains, traceId, requestId, errorType, tenantId } as LogQueryFilters
}

/** The answer read, or the typed failure when it does not have the expected shape. */
function reading<T>(read: () => T): T {
  try {
    return read()
  } catch (error) {
    throw new LogStoreUnavailableException(error)
  }
}

/** Queries the log store. */
@Injectable()
export class LogQueryService {
  private readonly client: StoreClient
  private readonly logger = new Logger(LogQueryService.name)
  /** Rows dropped and not yet reported. */
  private droppedRows = 0
  private warnedAt = Number.NEGATIVE_INFINITY

  constructor(
    @Inject(BYMAX_LOGGER_ADMIN_OPTIONS) private readonly options: ResolvedLoggerAdminOptions
  ) {
    this.client = new StoreClient(options)
  }

  /**
   * One page of entries, newest first.
   *
   * @param params - The window, filters, limit and cursor.
   * @returns The page, with a cursor when the window holds more.
   * @throws {InvalidLogQueryException} For a parameter that is not acceptable.
   * @throws {LogQueryLimitExceededException} For a parameter past a bound.
   * @throws {LogStoreUnavailableException} When the store cannot answer.
   */
  async queryEntries(params: LogQueryParams): Promise<LogQueryPage> {
    const { fromMs, toMs } = checkWindow(params.from, params.to, this.options.maxWindowMs)
    const limit = this.checkLimit(params.limit)
    const query = buildQuery(this.options, params)
    const fromNs = nanos(fromMs)
    const position = readCursor(params.cursor, fromNs, nanos(toMs))
    // A cursor this service issued never passes over more than the entries of one readable instant.
    if (position.skip >= this.tieCeiling()) throw new LogQueryLimitExceededException('cursor')
    const asked = limit + position.skip + 1
    const answer = await this.range(query, fromNs, position.endNs, asked, params.signal)
    const rows = answer.isFull
      ? await this.completeTimestamp(query, answer.rows, asked - 2, params.signal)
      : answer.rows
    const { page, nextCursor } = cutPage(rows, limit, position, answer.isFull)
    // Unreadable rows can leave a full answer with no entry to continue from.
    if (answer.isFull && nextCursor === null) {
      throw new LogStoreUnavailableException(new Error('no entry to continue from'))
    }
    return {
      entries: page.map((row) =>
        toLogEntry(row.timestampNs, row.line, row.labels, this.options.eventNameField)
      ),
      nextCursor
    }
  }

  /**
   * Entries per level in a window, under the same filters as the entries.
   *
   * @param params - The window and the filters.
   * @returns The counts; `isComplete` is false when the store limited the scan.
   */
  async countByLevel(params: LogCountParams): Promise<LogLevelCounts> {
    const { fromMs, toMs } = checkWindow(params.from, params.to, this.options.maxWindowMs)
    const query = buildQuery(this.options, countFilters(params))
    const body = await this.metric(
      `sum by (${LOKI_LEVEL_LABEL}) (count_over_time(${query} [${toMs - fromMs}ms]))`,
      toMs,
      params.signal
    )
    if (body === undefined) return { counts: {}, total: 0, unindexed: 0, isComplete: false }
    return reading(() => toLevelCounts(body))
  }

  /**
   * The entries of a window per level, in buckets of `stepMs`.
   *
   * One range query evaluates every bucket, so the buckets tile the window and sum to what
   * `countByLevel` returns for it. The edges are exact to the millisecond, which is the resolution of
   * the entries the logger writes; a stamp inside a millisecond may differ from `countByLevel` by one
   * at the two ends of the window.
   *
   * @param params - The window, the filters of a count and the width of a bucket.
   * @returns Every bucket, zero-filled, and the entries with no level label apart.
   * @throws {InvalidLogQueryException} For a `stepMs` that is not an integer of at least `minStepMs`
   *   dividing the window.
   * @throws {LogQueryLimitExceededException} For a window of more than `maxBuckets` buckets.
   */
  async countByLevelOverTime(params: LogOverTimeParams): Promise<LogLevelSeries> {
    const { fromMs, toMs } = checkWindow(params.from, params.to, this.options.maxWindowMs)
    const stepMs = checkStep(params.stepMs, toMs - fromMs)
    const { startMs, endMs, offsetMs } = bucketGrid(fromMs, toMs, stepMs)
    const grid = { fromMs, stepMs, slots: (toMs - fromMs) / stepMs, offsetMs }
    const query = buildQuery(this.options, countFilters(params))
    const shift = offsetMs === 0 ? '' : ` offset ${offsetMs}ms`
    const body = await this.metricRange(
      `sum by (${LOKI_LEVEL_LABEL}) (count_over_time(${query} [${stepMs}ms]${shift}))`,
      [nanos(startMs), nanos(endMs)],
      stepMs,
      params.signal
    )
    // Stryker disable next-line ArrayDeclaration: an answer with one value that has no points and an answer with none both leave every bucket at zero and the series incomplete.
    const answer = body ?? { data: { result: [] } }
    return reading(() => ({
      ...toLevelSeries(answer, grid),
      ...(body === undefined ? { isComplete: false } : {})
    }))
  }

  /**
   * The most frequent event names of a window.
   *
   * @param params - The window, the filters of a count and how many names to return.
   * @returns The names with their counts, what the rest add up to, and the entries whose name the
   *   grammar left out.
   * @throws {LogEventNamesNotEnabledException} When the surface was configured with no event field.
   */
  async countByEvent(params: LogEventParams): Promise<LogEventCounts> {
    const field = this.options.eventNameField
    if (field === undefined) throw new LogEventNamesNotEnabledException()
    const { fromMs, toMs } = checkWindow(params.from, params.to, this.options.maxWindowMs)
    const limit = this.checkEventLimit(params.limit)
    const base = `${buildQuery(this.options, countFilters(params))} ${eventParser(field)}`
    const named = `${base} ${eventGrammar()}`
    const range = `[${toMs - fromMs}ms]`
    const [top, valid, all] = await Promise.all([
      this.metric(
        `topk(${limit}, sum by (${EVENT_LABEL}) (count_over_time(${named} ${range})))`,
        toMs,
        params.signal
      ),
      this.metric(`sum(count_over_time(${named} ${range}))`, toMs, params.signal),
      this.metric(
        `sum(count_over_time(${base} | ${EVENT_LABEL}!="" ${range}))`,
        toMs,
        params.signal
      )
    ])
    if (top === undefined || valid === undefined || all === undefined) {
      return { events: [], total: 0, others: 0, dropped: 0, isComplete: false }
    }
    return reading(() => toEventCounts(top, valid, all, limit))
  }

  /**
   * The services, levels and error class names a window holds.
   *
   * @param params - The window.
   * @returns The distinct values, sorted.
   */
  async listFacets(params: LogWindowParams): Promise<LogFacets> {
    const { fromMs, toMs } = checkWindow(params.from, params.to, this.options.maxWindowMs)
    const bounds: [string, string][] = [
      ['query', buildSelector(this.options, {})],
      ['start', String(nanos(fromMs))],
      ['end', String(nanos(toMs))]
    ]
    const [services, levels, errors] = await Promise.all([
      this.client.get('/loki/api/v1/label/service_name/values', bounds, params.signal),
      this.client.get('/loki/api/v1/label/level/values', bounds, params.signal),
      this.errorTypes(toMs - fromMs, toMs, params.signal)
    ])
    return reading(() => ({
      services: labelValues(services),
      levels: labelValues(levels),
      ...errors
    }))
  }

  /**
   * The configured bounds and the state of the store; never its URL or authorization.
   *
   * @param signal - Cancels the probe.
   * @returns The state; a store that does not answer is reported, not thrown.
   */
  async describeConfig(signal?: AbortSignal): Promise<LogQueryConfig> {
    return {
      isStoreConfigured: this.client.configured,
      isStoreReachable: await this.probe(signal),
      retentionHours: this.options.retentionHours ?? null,
      maxWindowMs: this.options.maxWindowMs,
      maxLimit: this.options.maxLimit,
      timeoutMs: this.options.timeoutMs,
      maxResponseBytes: this.options.maxResponseBytes,
      maxFilterValueLength: ADMIN_LIMITS.maxFilterValueLength,
      maxBuckets: ADMIN_LIMITS.maxBuckets,
      minStepMs: ADMIN_LIMITS.minStepMs,
      eventNameField: this.options.eventNameField ?? null
    }
  }

  private async probe(signal?: AbortSignal): Promise<boolean> {
    const now = Date.now()
    try {
      await this.client.get(
        '/loki/api/v1/labels',
        [
          ['start', String(nanos(now - PROBE_WINDOW_MS))],
          ['end', String(nanos(now))]
        ],
        signal
      )
      return true
    } catch {
      return false
    }
  }

  private checkLimit(limit: number | undefined): number {
    if (limit === undefined) return Math.min(ADMIN_LIMITS.defaultLimit, this.options.maxLimit)
    if (!Number.isInteger(limit) || limit < 1) {
      throw new InvalidLogQueryException('limit')
    }
    if (limit > this.options.maxLimit) throw new LogQueryLimitExceededException('limit')
    return limit
  }

  private checkEventLimit(limit: number | undefined): number {
    if (limit === undefined) return ADMIN_LIMITS.defaultEventLimit
    if (!Number.isInteger(limit) || limit < 1) throw new InvalidLogQueryException('limit')
    if (limit > ADMIN_LIMITS.maxEventLimit) throw new LogQueryLimitExceededException('limit')
    return limit
  }

  /** One more than the entries one instant may hold: twice the largest page. */
  private tieCeiling(): number {
    return this.options.maxLimit * 2 + 1
  }

  private async range(
    query: string,
    startNs: bigint,
    endNs: bigint,
    limit: number,
    signal?: AbortSignal
  ): Promise<RangeRows> {
    const body = await this.client.get(
      '/loki/api/v1/query_range',
      [
        ['query', query],
        ['start', String(startNs)],
        ['end', String(endNs)],
        ['limit', String(limit)],
        ['direction', 'backward']
      ],
      signal
    )
    return reading(() => {
      // Only what was asked for: an entry outside [start, end) is not part of the answer.
      const rows = readRows(body)
      const received = countRows(body)
      const dropped = received - rows.length
      if (dropped > 0) this.reportDropped(dropped)
      const isFull = received >= limit
      const kept = rows.filter((row) => row.ts >= startNs && row.ts < endNs)
      // With a row dropped from a full answer, what is left says nothing about what else there is.
      if (isFull && kept.length < rows.length) {
        throw new Error('rows outside the range in a full answer')
      }
      return { rows: kept, isFull }
    })
  }

  private reportDropped(dropped: number): void {
    this.droppedRows += dropped
    const now = performance.now()
    if (now - this.warnedAt < DROP_WARNING_INTERVAL_MS) return
    this.logger.warn(`LOG_QUERY_ROWS_DROPPED count=${this.droppedRows}`)
    this.droppedRows = 0
    this.warnedAt = now
  }

  /**
   * A full answer may have cut the entries of its oldest timestamp, and which of them it kept is not
   * the same from one request to the next. When the page reaches that timestamp, all of it is read.
   */
  private async completeTimestamp(
    query: string,
    rows: LogRow[],
    lastOfPage: number,
    signal?: AbortSignal
  ): Promise<LogRow[]> {
    const oldest = rows.at(-1)?.ts
    // With unreadable rows dropped, the page may end before the position it asked for.
    const last = rows[Math.min(lastOfPage, rows.length - 1)]
    if (oldest === undefined || last?.ts !== oldest) return rows
    const ceiling = this.tieCeiling()
    const group = await this.range(query, oldest, oldest + 1n, ceiling, signal)
    if (group.isFull) throw new LogQueryLimitExceededException('cursor')
    return sortRows([...rows.filter((row) => row.ts !== oldest), ...group.rows])
  }

  /** The body of an instant query, or `undefined` when the store refused it as too large. */
  private async metric(query: string, toMs: number, signal?: AbortSignal): Promise<unknown> {
    // The range of an instant query is open at its start and closed at `time`; one nanosecond
    // before `to` makes it the half-open window of the other reads.
    return this.metricGet(
      '/loki/api/v1/query',
      [
        ['query', query],
        ['time', String(nanos(toMs) - 1n)]
      ],
      signal
    )
  }

  private async metricRange(
    query: string,
    [startNs, endNs]: readonly [bigint, bigint],
    stepMs: number,
    signal?: AbortSignal
  ): Promise<unknown> {
    return this.metricGet(
      '/loki/api/v1/query_range',
      [
        ['query', query],
        ['start', String(startNs)],
        ['end', String(endNs)],
        ['step', `${stepMs}ms`]
      ],
      signal
    )
  }

  private async metricGet(
    path: StorePath,
    params: [string, string][],
    signal?: AbortSignal
  ): Promise<unknown> {
    try {
      return await this.client.get(path, params, signal)
    } catch (error) {
      const cause = (error as LogStoreUnavailableException).cause
      if (cause instanceof StoreStatusError && cause.status === 400) return undefined
      throw error
    }
  }

  private async errorTypes(
    rangeMs: number,
    toMs: number,
    signal?: AbortSignal
  ): Promise<{ errorTypes: string[]; isComplete: boolean }> {
    const lines = `${buildSelector(this.options, {})} | json ${ERROR_TYPE_FIELDS} | __error__=""`
    const body = await this.metric(
      `sum by (q_error, q_err) (count_over_time(${lines} | q_error!="" or q_err!="" [${rangeMs}ms]))`,
      toMs,
      signal
    )
    if (body === undefined) return { errorTypes: [], isComplete: false }
    return reading(() => {
      const { series, isComplete } = readSeries(body)
      return { errorTypes: metricValues(series, ['q_error', 'q_err']), isComplete }
    })
  }
}
