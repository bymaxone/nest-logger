/**
 * Reads the rows of a range answer and cuts one page of them, with its cursor.
 *
 * Layer: admin, utils. The cursor is `<nanoseconds>:<count>`: the timestamp of the last entry given
 * and how many entries of that timestamp were given. A cursor that only said "before this instant"
 * would skip the entries that share it.
 */
import { InvalidLogQueryException } from '../errors/log-query.errors'

/** One stored line with its stream labels. */
export interface LogRow {
  readonly ts: bigint
  readonly timestampNs: string
  readonly line: string
  readonly labels: Readonly<Record<string, string>>
}

const CURSOR = /^(\d{1,25}):(\d{1,6})$/
/** A row timestamp: no longer than the one a cursor takes, checked before it is converted. */
const TIMESTAMP_NS = /^\d{1,25}$/

/** Where a page starts: the exclusive end of the request and the entries to pass over there. */
export interface CursorPosition {
  readonly endNs: bigint
  readonly skip: number
}

/** A text that orders two rows of one timestamp the same way in every answer. */
function tieKey(row: LogRow): string {
  const labels = Object.keys(row.labels)
    .sort()
    .map((name) => [name, row.labels[name]])
  return JSON.stringify([labels, row.line])
}

/** Newest first; rows of one timestamp in the order of their labels and text. */
export function sortRows(rows: LogRow[]): LogRow[] {
  return rows.sort((a, b) => {
    if (a.ts < b.ts) return 1
    if (a.ts > b.ts) return -1
    return tieKey(a) < tieKey(b) ? -1 : 1
  })
}

/** The string labels of a stream, own members only. */
function readLabels(stream: object): Record<string, string> {
  return Object.fromEntries(
    Object.entries(stream).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )
}

/**
 * The rows of a `query_range` answer, sorted.
 *
 * @throws {Error} When the answer does not have that shape, or holds a timestamp that is not up to 25
 * digits or that no date can hold.
 */
export function readRows(body: unknown): LogRow[] {
  const result = (body as { data?: { result?: unknown } } | null)?.data?.result
  if (!Array.isArray(result)) throw new Error('unexpected answer')
  const rows: LogRow[] = []
  for (const item of result as unknown[]) {
    const { stream, values } = item as { stream?: unknown; values?: unknown }
    if (typeof stream !== 'object' || stream === null || !Array.isArray(values)) {
      throw new Error('unexpected stream')
    }
    const labels = readLabels(stream)
    for (const [timestampNs, line] of values as [unknown, unknown][]) {
      if (typeof timestampNs !== 'string' || typeof line !== 'string') continue
      if (!TIMESTAMP_NS.test(timestampNs)) throw new Error('unexpected timestamp')
      const ts = BigInt(timestampNs)
      if (Number.isNaN(new Date(Number(ts / 1_000_000n)).getTime())) {
        throw new Error('unexpected timestamp')
      }
      rows.push({ ts, timestampNs, line, labels })
    }
  }
  return sortRows(rows)
}

/**
 * The position a cursor names, inside the window of the call.
 *
 * @throws {InvalidLogQueryException} For text that is not a cursor, or one outside the window.
 */
export function readCursor(
  cursor: string | undefined,
  fromNs: bigint,
  toNs: bigint
): CursorPosition {
  if (cursor === undefined) return { endNs: toNs, skip: 0 }
  const match = typeof cursor === 'string' ? CURSOR.exec(cursor) : null
  if (match === null) throw new InvalidLogQueryException('cursor')
  const ns = BigInt(match[1] as string)
  // A timestamp outside the window would let a caller read past `to` and past its bound.
  if (ns < fromNs || ns >= toNs) throw new InvalidLogQueryException('cursor')
  return { endNs: ns + 1n, skip: Number(match[2]) }
}

/**
 * One page of sorted rows and the cursor of the next, or `null` when there is none. `hasMore` says
 * the store may hold entries past these rows, so a page that gives any of them has a next one.
 */
export function cutPage(
  rows: readonly LogRow[],
  limit: number,
  position: CursorPosition,
  hasMore = false
): { page: readonly LogRow[]; nextCursor: string | null } {
  const page = rows.slice(position.skip, position.skip + limit)
  const last = page.at(-1)
  if (last === undefined || (!hasMore && rows.length <= position.skip + limit)) {
    return { page, nextCursor: null }
  }
  const given = page.filter((row) => row.ts === last.ts).length
  const before = position.endNs - 1n === last.ts ? position.skip : 0
  return { page, nextCursor: `${last.timestampNs}:${given + before}` }
}
