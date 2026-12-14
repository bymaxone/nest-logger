/**
 * Read-only queries over the log store.
 *
 * Layer: admin, services. Every parameter is validated before a request is sent; the store is only
 * asked what the validated parameters describe, inside the fixed selector the host configured.
 */
import { Inject, Injectable } from '@nestjs/common'

import { LOKI_LEVEL_LABEL } from '../../shared/constants/loki-labels.constants'
import { ADMIN_LIMITS, BYMAX_LOGGER_ADMIN_OPTIONS } from '../admin.constants'
import {
  InvalidLogQueryException,
  LogQueryLimitExceededException,
  LogStoreUnavailableException
} from '../errors/log-query.errors'
import type { ResolvedLoggerAdminOptions } from '../interfaces/admin-options.interface'
import type {
  LogCountParams,
  LogFacets,
  LogLevelCounts,
  LogQueryConfig,
  LogQueryPage,
  LogQueryParams,
  LogWindowParams
} from '../types/log-query.types'
import { toLogEntry } from '../utils/log-entry.util'
import { labelValues, metricValues, readSeries, toLevelCounts } from '../utils/log-metric.util'
import { cutPage, readCursor, readRows, sortRows, type LogRow } from '../utils/log-page.util'
import {
  buildQuery,
  buildSelector,
  checkWindow,
  ERROR_TYPE_FIELDS,
  nanos,
  type LogQueryFilters
} from '../utils/logql.util'
import { StoreClient, StoreStatusError } from './store-client'

/** How far back the readiness probe looks. */
const PROBE_WINDOW_MS = 60_000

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
    let rows = await this.range(query, fromNs, position.endNs, asked, params.signal)
    if (rows.length >= asked) {
      rows = await this.completeTimestamp(query, rows, asked - 2, params.signal)
    }
    const { page, nextCursor } = cutPage(rows, limit, position)
    return {
      entries: page.map((row) => toLogEntry(row.timestampNs, row.line, row.labels)),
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
    const { services, contains, traceId, requestId, errorType } = params
    // Named one by one so that `levels` is never a filter of a count by level. The builder reads an
    // `undefined` filter as an absent one, which is what the assertion states.
    const filters = { services, contains, traceId, requestId, errorType } as LogQueryFilters
    const query = buildQuery(this.options, filters)
    const body = await this.metric(
      `sum by (${LOKI_LEVEL_LABEL}) (count_over_time(${query} [${toMs - fromMs}ms]))`,
      toMs,
      params.signal
    )
    if (body === undefined) return { counts: {}, total: 0, unindexed: 0, isComplete: false }
    return reading(() => toLevelCounts(body))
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
      maxFilterValueLength: ADMIN_LIMITS.maxFilterValueLength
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
  ): Promise<LogRow[]> {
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
      const kept = rows.filter((row) => row.ts >= startNs && row.ts < endNs)
      // With a row dropped from a full answer, what is left says nothing about what else there is.
      if (rows.length >= limit && kept.length < rows.length) {
        throw new Error('rows outside the range in a full answer')
      }
      return kept
    })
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
    const oldest = (rows.at(-1) as LogRow).ts
    if ((rows[lastOfPage] as LogRow).ts !== oldest) return rows
    const ceiling = this.tieCeiling()
    const group = await this.range(query, oldest, oldest + 1n, ceiling, signal)
    if (group.length >= ceiling) throw new LogQueryLimitExceededException('cursor')
    return sortRows([...rows.filter((row) => row.ts !== oldest), ...group])
  }

  /** The body of an instant query, or `undefined` when the store refused it as too large. */
  private async metric(query: string, toMs: number, signal?: AbortSignal): Promise<unknown> {
    try {
      // The range of an instant query is open at its start and closed at `time`; one nanosecond
      // before `to` makes it the half-open window of the other reads.
      return await this.client.get(
        '/loki/api/v1/query',
        [
          ['query', query],
          ['time', String(nanos(toMs) - 1n)]
        ],
        signal
      )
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
