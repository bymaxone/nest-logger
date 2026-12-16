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

  // Protects the offset: a bucket is evaluated `offsetMs` after the last millisecond it holds, and the
  // offset is half a step here, so a point read with the wrong sign of it lands in another bucket.
  it('places a point by the offset the query used', () => {
    const offsetMs = STEP / 2
    const at = (FROM + 2 * STEP - 1 + offsetMs) / 1000
    const series = toLevelSeries(
      matrix({ metric: { level: 'info' }, values: [[at, '4']] }),
      grid(3, offsetMs)
    )

    expect(series.buckets.map((bucket) => bucket.counts)).toEqual([
      { info: 0 },
      { info: 4 },
      { info: 0 }
    ])
    expect(series.isComplete).toBe(true)
  })

  // Protects the series with no list of points: it adds nothing and the reading is incomplete.
  it('reads a series without points as incomplete', () => {
    const at = (FROM + STEP) / 1000
    const series = toLevelSeries(
      matrix({ metric: { level: 'warn' } }, { metric: { level: 'info' }, values: [[at, '1']] }),
      grid(1)
    )

    expect(series.buckets[0]?.counts).toEqual({ info: 1 })
    expect(series.isComplete).toBe(false)
  })

  // Protects the entries with no level: an empty label is no label, so the count is kept apart.
  it('counts a series with an empty level label apart', () => {
    const at = (FROM + STEP) / 1000
    const series = toLevelSeries(matrix({ metric: { level: '' }, values: [[at, '2']] }), grid(1))

    expect(series.unindexed).toBe(2)
    expect(series.buckets[0]?.counts).toEqual({})
  })

  // Protects the order of the levels in a bucket, whichever order the store sent the series in.
  it('lists the levels of a bucket in alphabetical order', () => {
    const at = (FROM + STEP) / 1000
    const series = toLevelSeries(
      matrix(
        { metric: { level: 'warn' }, values: [[at, '1']] },
        { metric: { level: 'debug' }, values: [[at, '1']] },
        { metric: { level: 'info' }, values: [[at, '1']] }
      ),
      grid(1)
    )

    expect(Object.keys(series.buckets[0]?.counts ?? {})).toEqual(['debug', 'info', 'warn'])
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

describe('toLevelSeries with a point outside the grid', () => {
  const OK = (FROM + STEP) / 1000

  // Protects the refusal of every point that names no bucket of the window: the reading drops it,
  // counts nothing for it and says it is incomplete, whatever form its time or amount takes.
  it.each([
    ['not a number', 'abc'],
    ['missing', undefined],
    ['null, which is read as the epoch', null],
    ['infinite', Number.POSITIVE_INFINITY],
    ['negative infinite', Number.NEGATIVE_INFINITY],
    ['not a number as a float', Number.NaN],
    ['before the window', FROM / 1000],
    ['one step past the window', (FROM + 4 * STEP) / 1000],
    ['far past the window', 1e21],
    ['a fraction of a bucket before the window', (FROM + 0.4 * STEP) / 1000 - 1]
  ])('drops a point whose time is %s', (_name, time) => {
    const series = toLevelSeries(
      matrix({
        metric: { level: 'info' },
        values: [
          [time, '9'],
          [OK, '1']
        ]
      }),
      grid(3)
    )

    expect(series.buckets.map((bucket) => bucket.counts)).toEqual([
      { info: 1 },
      { info: 0 },
      { info: 0 }
    ])
    expect(series.unindexed).toBe(0)
    expect(series.isComplete).toBe(false)
  })

  // Protects the same refusal for a point with no level, which would otherwise reach `unindexed`.
  it('drops a point outside the window before it reaches the unindexed count', () => {
    const series = toLevelSeries(
      matrix({
        metric: {},
        values: [
          [1e21, '9'],
          [OK, '2']
        ]
      }),
      grid(3)
    )

    expect(series.unindexed).toBe(2)
    expect(series.isComplete).toBe(false)
  })

  // Protects the amount: one that is not a finite number is dropped, even at a valid time.
  it.each([['x'], [undefined], [Number.POSITIVE_INFINITY]])('drops an amount of %p', (amount) => {
    const series = toLevelSeries(
      matrix({ metric: { level: 'info' }, values: [[OK, amount]] }),
      grid(3)
    )

    expect(series.buckets.map((bucket) => bucket.counts)).toEqual([{}, {}, {}])
    expect(series.isComplete).toBe(false)
  })

  // Protects what the store sends as text: a time and an amount in a string are read as numbers.
  it('reads a time and an amount sent as text', () => {
    const series = toLevelSeries(
      matrix({ metric: { level: 'info' }, values: [[String(OK), '4']] }),
      grid(3)
    )

    expect(series.buckets[0]?.counts).toEqual({ info: 4 })
    expect(series.isComplete).toBe(true)
  })

  // Protects a value that is no pair: it is dropped, and the reading says so.
  it.each([['text'], [7], [null]])('drops a point that is %p', (point) => {
    const series = toLevelSeries(matrix({ metric: { level: 'info' }, values: [point] }), grid(3))

    expect(series.buckets[0]?.counts).toEqual({})
    expect(series.isComplete).toBe(false)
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

  // Protects the order of the names themselves: by code unit, so a name comes before the longer name
  // that starts with it and a digit comes before an underscore, which a locale order does not do.
  it('orders equal counts by code unit, not by locale', () => {
    const top = matrix(
      ...['a_b', 'a.b', 'b', 'a', 'a1'].map((event) => ({
        metric: { q_event: event },
        value: [0, '1']
      }))
    )
    const sample = matrix({ metric: {}, value: [0, '5'] })

    expect(toEventCounts(top, sample, sample, 5).events.map((item) => item.event)).toEqual([
      'a',
      'a.b',
      'a1',
      'a_b',
      'b'
    ])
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
