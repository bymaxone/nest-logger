/**
 * Pins how a range answer is read and cut: the total order of rows, the refusal of a malformed
 * answer or cursor, and the position the next cursor names.
 *
 * Layer: server, utils, tests. The admin subpath.
 */
import { InvalidLogQueryException } from '../errors/log-query.errors'
import { cutPage, readCursor, readRows, sortRows, type LogRow } from './log-page.util'

const row = (ts: bigint, line: string, labels: Record<string, string> = {}): LogRow => ({
  ts,
  timestampNs: String(ts),
  line,
  labels
})

const answer = (result: unknown): unknown => ({ data: { result } })

describe('sortRows', () => {
  // Protects the order of a page: newest first, whatever order the store answered in.
  it('puts the newest row first', () => {
    const older = row(1n, 'a')
    const newer = row(2n, 'b')

    expect(sortRows([older, newer])).toEqual([newer, older])
    expect(sortRows([newer, older])).toEqual([newer, older])
  })

  // Protects the cursor: rows of one instant must come in the same order in every answer.
  it('orders rows of one instant by their text, whatever the input order', () => {
    const first = row(1n, 'a')
    const second = row(1n, 'b')

    expect(sortRows([second, first])).toEqual([first, second])
    expect(sortRows([first, second])).toEqual([first, second])
  })

  // Protects that the stream labels, names and values, decide before the text does.
  it('orders rows of one instant by their labels before their text', () => {
    const first = row(1n, 'b', { a: '1' })
    const second = row(1n, 'a', { a: '2' })

    expect(sortRows([second, first])).toEqual([first, second])
    expect(sortRows([first, second])).toEqual([first, second])
  })

  // Protects the order from the member order of the labels, which a store does not promise.
  it('orders by label name, not by the order the labels were written in', () => {
    const first = row(1n, 'x', { b: '1', a: '1' })
    const second = row(1n, 'x', { a: '2', b: '0' })

    expect(sortRows([second, first])).toEqual([first, second])
  })

  // Protects the stability of the order: rows that cannot be told apart are not swapped.
  it('keeps the given order of rows that are wholly equal', () => {
    const first = row(1n, 'a')
    const second = row(1n, 'a')

    const [head, tail] = sortRows([first, second])

    expect(head).toBe(first)
    expect(tail).toBe(second)
  })
})

describe('readRows', () => {
  // Protects the labels handed on: only the ones that are text.
  it('keeps only the string labels of a stream', () => {
    const rows = readRows(answer([{ stream: { a: 'x', n: 5 }, values: [['1', 'l']] }]))

    expect(rows[0]?.labels).toEqual({ a: 'x' })
  })

  // Protects the report of a store that answers in a shape the surface cannot read.
  it.each([
    ['unexpected answer', { data: {} }],
    ['unexpected answer', answer('abc')],
    ['unexpected stream', answer([{ stream: null, values: [] }])],
    ['unexpected timestamp', answer([{ stream: {}, values: [['9'.repeat(30), 'l']] }])]
  ])('fails with "%s"', (message, body) => {
    expect(() => readRows(body)).toThrow(new Error(message))
  })
})

describe('readCursor', () => {
  // Protects the cursor type: a list that prints like a cursor is not one.
  it.each([[['1500:0']], ['nonsense'], ['2000:0']])('refuses %p, naming the cursor', (cursor) => {
    const act = (): unknown => readCursor(cursor as never, 1000n, 2000n)

    expect(act).toThrow(InvalidLogQueryException)
    expect(act).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ details: { parameter: 'cursor' } })
      })
    )
  })
})

describe('cutPage', () => {
  const rows = [row(10n, 'a'), row(10n, 'b'), row(5n, 'c'), row(5n, 'd'), row(1n, 'e')]

  // Protects the end of the listing: a page that takes the last row offers no next page.
  it('gives no cursor when the page ends on the last row', () => {
    expect(cutPage(rows, 5, { endNs: 11n, skip: 0 }).nextCursor).toBeNull()
  })

  // Protects the cursor of a one row page: it names that row.
  it('names the only row of a page of one', () => {
    expect(cutPage(rows, 1, { endNs: 11n, skip: 0 }).nextCursor).toBe('10:1')
  })

  // Protects the count: what was skipped at an earlier instant is not added to a later one.
  it('counts only the rows of the instant the page ends on', () => {
    expect(cutPage(rows, 2, { endNs: 11n, skip: 2 }).nextCursor).toBe('5:2')
  })

  // Protects the paging inside one instant: what earlier pages gave there is added.
  it('adds what was already given of the instant the page started at', () => {
    const same = [row(10n, 'a'), row(10n, 'b'), row(10n, 'c')]

    expect(cutPage(same, 1, { endNs: 11n, skip: 1 }).nextCursor).toBe('10:2')
  })
})
