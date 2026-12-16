/**
 * Reads the answers of the metric queries and of the label values of the store.
 *
 * Layer: admin, utils. A store that answers with warnings, or with a number that is not one, gave a
 * partial reading, and the result says so.
 */
import { LOKI_LEVEL_LABEL } from '../../shared/constants/loki-labels.constants'
import type { LogLevelCounts } from '../types/log-query.types'

/** One series of a metric answer: an instant query fills `value`, a range query fills `values`. */
export interface Series {
  readonly metric?: Readonly<Record<string, unknown>>
  /** The sample of an instant answer. */
  readonly value?: readonly unknown[]
  /** The samples of a range answer. */
  readonly values?: unknown
}

/** The series of an instant query, and whether the store warned that it limited the scan. */
export function readSeries(body: unknown): { series: Series[]; isComplete: boolean } {
  const answer = body as { data?: { result?: unknown }; warnings?: unknown } | null
  const result = answer?.data?.result
  if (!Array.isArray(result)) throw new Error('unexpected answer')
  const warned = Array.isArray(answer?.warnings) && answer.warnings.length > 0
  return { series: result as Series[], isComplete: !warned }
}

/** The counts of a `sum by (level)` answer; a series with no level is counted apart. */
export function toLevelCounts(body: unknown): LogLevelCounts {
  const { series, isComplete } = readSeries(body)
  const counts = new Map<string, number>()
  let total = 0
  let unindexed = 0
  let complete = isComplete
  for (const item of series) {
    const amount = Number(item.value?.[1])
    if (!Number.isFinite(amount)) {
      complete = false
      continue
    }
    total += amount
    const level = item.metric?.[LOKI_LEVEL_LABEL]
    if (typeof level === 'string' && level !== '') counts.set(level, amount)
    else unindexed += amount
  }
  return { counts: Object.fromEntries(counts), total, unindexed, isComplete: complete }
}

/** The distinct values of the named members of each series, sorted. */
export function metricValues(series: readonly Series[], names: readonly string[]): string[] {
  const values = new Set<string>()
  for (const item of series) {
    for (const name of names) {
      const value = item.metric?.[name]
      if (typeof value === 'string' && value !== '') values.add(value)
    }
  }
  return [...values].sort()
}

/** The values of a label, sorted. The store leaves `data` out when there is none. */
export function labelValues(body: unknown): string[] {
  const answer = body as { status?: unknown; data?: unknown } | null
  if (answer?.status !== 'success') throw new Error('unexpected answer')
  const data = answer.data ?? []
  if (!Array.isArray(data)) throw new Error('unexpected answer')
  return data.filter((value): value is string => typeof value === 'string').sort()
}
