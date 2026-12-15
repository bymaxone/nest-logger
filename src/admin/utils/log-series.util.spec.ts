/**
 * Pins the reading of the answers of a count over time and of a count by event.
 *
 * Layer: server, utils, tests. The admin subpath.
 */
import { toEventCounts, toLevelSeries, toScalar } from './log-series.util'

const FROM = 1_800_000_000_000
const STEP = 60_000

const grid = (slots: number, offsetMs = 0): Parameters<typeof toLevelSeries>[1] => ({
  fromMs: FROM,
  stepMs: STEP,
  slots,
  offsetMs
})

const matrix = (...series: unknown[]): unknown => ({ data: { result: series } })

describe('toLevelSeries', () => {
  // Protects the walk over a series with no points: it adds nothing and is not a failure.
  it('reads a series with an empty list of points as zero', () => {
    const series = toLevelSeries(matrix({ metric: { level: 'info' }, values: [] }), grid(2))

    expect(series.buckets).toEqual([
      { start: FROM, counts: {} },
      { start: FROM + STEP, counts: {} }
    ])
    expect(series.isComplete).toBe(true)
  })

  // Protects the sum of two points that fall in one bucket.
  it('adds two points of one level in one bucket', () => {
    const at = (FROM + STEP) / 1000
    const series = toLevelSeries(
      matrix({
        metric: { level: 'info' },
        values: [
          [at, '2'],
          [at, '3']
        ]
      }),
      grid(1)
    )

    expect(series.buckets[0]?.counts).toEqual({ info: 5 })
  })

  // Protects the slot arithmetic at both ends: one before the first and one past the last.
  it.each([
    ['before the first bucket', FROM / 1000],
    ['past the last bucket', (FROM + 3 * STEP) / 1000],
    ['not a number', Number.NaN]
  ])('refuses a point %s', (_name, at) => {
    const series = toLevelSeries(
      matrix({ metric: { level: 'info' }, values: [[at, '1']] }),
      grid(2)
    )

    expect(series.isComplete).toBe(false)
    expect(series.buckets.every((bucket) => Object.keys(bucket.counts).length === 0)).toBe(true)
  })
})

describe('toLevelSeries with an offset', () => {
  // Protects the offset: a point is named by where the evaluation sits, less the offset.
  it('places a point evaluated an offset after the last millisecond of a bucket', () => {
    const at = (FROM + STEP - 1 + 7_000) / 1000
    const series = toLevelSeries(
      matrix({ metric: { level: 'info' }, values: [[at, '4']] }),
      grid(2, 7_000)
    )

    expect(series.buckets[0]?.counts).toEqual({ info: 4 })
    expect(series.isComplete).toBe(true)
  })
})

describe('toScalar', () => {
  // Protects the empty vector: a sum over nothing yields no series.
  it('reads an empty vector as zero', () => {
    expect(toScalar(matrix())).toEqual({ amount: 0, isComplete: true })
  })

  // Protects the number: a sample that is not one is not a count.
  it('reads a sample that is not a number as incomplete', () => {
    expect(toScalar(matrix({ metric: {}, value: [0, 'x'] }))).toEqual({
      amount: 0,
      isComplete: false
    })
    expect(toScalar(matrix({ metric: {} }))).toEqual({ amount: 0, isComplete: false })
  })
})

describe('toEventCounts', () => {
  // Protects the cut: a store that sends more names than asked is cut to the limit.
  it('cuts the names to the limit', () => {
    const top = matrix(
      { metric: { q_event: 'a' }, value: [0, '3'] },
      { metric: { q_event: 'b' }, value: [0, '2'] }
    )
    const sample = matrix({ metric: {}, value: [0, '5'] })

    expect(toEventCounts(top, sample, sample, 1)).toMatchObject({
      events: [{ event: 'a', count: 3 }],
      others: 2
    })
  })

  // Protects the order of equal counts: by name, whichever order the store sent them in.
  it.each([
    ['b', 'a'],
    ['a', 'b']
  ])('orders equal counts by name when the store sent %s then %s', (first, second) => {
    const top = matrix(
      { metric: { q_event: first }, value: [0, '2'] },
      { metric: { q_event: second }, value: [0, '2'] }
    )
    const sample = matrix({ metric: {}, value: [0, '4'] })

    expect(toEventCounts(top, sample, sample, 5).events.map((item) => item.event)).toEqual([
      'a',
      'b'
    ])
  })
})
