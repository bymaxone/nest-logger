/**
 * Reads the answers of a count over time and of a count by event.
 *
 * Layer: admin, utils. As in `log-metric.util`, a store that warns, or answers with a number or a
 * point that is not one, gave a partial reading, and the result says so.
 */
import { LOKI_LEVEL_LABEL } from '../../shared/constants/loki-labels.constants'
import type {
  LogEventCount,
  LogEventCounts,
  LogLevelBucket,
  LogLevelSeries
} from '../types/log-query.types'
import { EVENT_LABEL, readEventName } from './event-name.util'
import { readSeries } from './log-metric.util'

interface MatrixSeries {
  readonly metric?: Readonly<Record<string, unknown>>
  readonly values?: unknown
  readonly value?: readonly unknown[]
}

export type { Grid }

interface Point {
  readonly slot: number
  readonly amount: number
}

/** The buckets of a window and where each was evaluated, as {@link bucketGrid} lays them out. */
interface Grid {
  readonly fromMs: number
  readonly stepMs: number
  readonly slots: number
  readonly offsetMs: number
}

/**
 * The bucket a point of a range answer belongs to. A bucket is evaluated `offsetMs` after the last
 * millisecond it holds, so its point sits a whole number of steps, less that millisecond, after the
 * start of the window, and rounding to the nearest step names it whatever a float of seconds does to
 * the last digits.
 */
function readPoint(raw: unknown, grid: Grid): Point | undefined {
  if (!Array.isArray(raw)) return undefined
  const { fromMs, stepMs, slots, offsetMs } = grid
  const slot = Math.round((Number(raw[0]) * 1000 - offsetMs - fromMs) / stepMs) - 1
  const amount = Number(raw[1])
  if (!Number.isInteger(slot) || slot < 0 || slot >= slots) return undefined
  return Number.isFinite(amount) ? { slot, amount } : undefined
}

/** The level a series counts, or `undefined` for the entries with no level label. */
function levelOf(item: MatrixSeries): string | undefined {
  const level = item.metric?.[LOKI_LEVEL_LABEL]
  return typeof level === 'string' && level !== '' ? level : undefined
}

/** The zero-filled buckets of per-level cells. */
function toBuckets(
  cells: readonly Map<string, number>[],
  levels: ReadonlySet<string>,
  fromMs: number,
  stepMs: number
): LogLevelBucket[] {
  const names = [...levels].sort()
  return cells.map((cell, index) => ({
    start: fromMs + index * stepMs,
    counts: Object.fromEntries(names.map((name) => [name, cell.get(name) ?? 0]))
  }))
}

/** One empty cell of per-level counts for each bucket of the window. */
function zeroCells(slots: number): Map<string, number>[] {
  return Array.from({ length: slots }, () => new Map<string, number>())
}

/**
 * The series of a window the store would not answer: every bucket empty and the reading incomplete.
 *
 * @param grid - The window, the width of a bucket, how many buckets there are and the offset used.
 * @returns Every bucket with no counts, nothing unindexed, and `isComplete` false.
 */
export function emptyLevelSeries(grid: Grid): LogLevelSeries {
  const { fromMs, stepMs, slots } = grid
  return {
    stepMs,
    buckets: toBuckets(zeroCells(slots), new Set<string>(), fromMs, stepMs),
    unindexed: 0,
    isComplete: false
  }
}

/**
 * The per-level counts of a `sum by (level)` range answer, one bucket per step of the window.
 *
 * @param body - The answer of the range query.
 * @param grid - The window, the width of a bucket, how many buckets there are and the offset used.
 * @returns Every bucket, zero-filled; entries with no level label are summed apart.
 */
export function toLevelSeries(body: unknown, grid: Grid): LogLevelSeries {
  const { fromMs, stepMs, slots } = grid
  const { series, isComplete } = readSeries(body)
  const cells = zeroCells(slots)
  const levels = new Set<string>()
  let unindexed = 0
  let complete = isComplete
  for (const item of series as MatrixSeries[]) {
    const level = levelOf(item)
    if (!Array.isArray(item.values)) {
      complete = false
      continue
    }
    for (const raw of item.values as unknown[]) {
      const point = readPoint(raw, grid)
      if (point === undefined) {
        complete = false
        continue
      }
      if (level === undefined) {
        unindexed += point.amount
        continue
      }
      levels.add(level)
      const cell = cells[point.slot] as Map<string, number>
      cell.set(level, (cell.get(level) ?? 0) + point.amount)
    }
  }
  return {
    stepMs,
    buckets: toBuckets(cells, levels, fromMs, stepMs),
    unindexed,
    isComplete: complete
  }
}

/** The value of a single-sample answer: `sum(...)` yields no series at all when nothing matched. */
export function toScalar(body: unknown): { amount: number; isComplete: boolean } {
  const { series, isComplete } = readSeries(body)
  if (series.length === 0) return { amount: 0, isComplete }
  const amount = Number(series[0]?.value?.[1])
  return Number.isFinite(amount) ? { amount, isComplete } : { amount: 0, isComplete: false }
}

/** The names of a `topk` answer, most frequent first; a name outside the grammar is not one. */
function toEvents(body: unknown, limit: number): { events: LogEventCount[]; isComplete: boolean } {
  const { series, isComplete } = readSeries(body)
  let complete = isComplete
  const events: LogEventCount[] = []
  for (const item of series) {
    const event = readEventName(item.metric?.[EVENT_LABEL])
    const count = Number(item.value?.[1])
    if (event === undefined || !Number.isFinite(count)) {
      complete = false
      continue
    }
    events.push({ event, count })
  }
  const names = events.map((item) => item.event).sort()
  events.sort((a, b) => b.count - a.count || names.indexOf(a.event) - names.indexOf(b.event))
  return { events: events.slice(0, limit), isComplete: complete }
}

/**
 * The result of a count by event from its three answers.
 *
 * @param top - The `topk` answer: the most frequent names inside the grammar.
 * @param valid - The count of every entry whose name is inside the grammar.
 * @param all - The count of every entry that carries a name at all.
 * @param limit - How many names were asked for.
 * @returns The names, what the others add up to, and what the grammar left out.
 */
export function toEventCounts(
  top: unknown,
  valid: unknown,
  all: unknown,
  limit: number
): LogEventCounts {
  const named = toEvents(top, limit)
  const total = toScalar(valid)
  const every = toScalar(all)
  const listed = named.events.reduce((sum, item) => sum + item.count, 0)
  return {
    events: named.events,
    total: total.amount,
    others: Math.max(0, total.amount - listed),
    dropped: Math.max(0, every.amount - total.amount),
    isComplete: named.isComplete && total.isComplete && every.isComplete
  }
}
