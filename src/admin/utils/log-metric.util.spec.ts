/**
 * Pins the reading of metric and label answers: what counts as partial, what is left out, and the
 * refusal of an answer of another shape.
 *
 * Layer: server, utils, tests. The admin subpath.
 */
import { labelValues, metricValues, readSeries, toLevelCounts } from './log-metric.util'

const answer = (result: unknown, warnings?: unknown): unknown => ({ data: { result }, warnings })

describe('readSeries', () => {
  // Protects the report of an answer that has no series list.
  it('fails on an answer with no result list', () => {
    expect(() => readSeries({ data: {} })).toThrow(new Error('unexpected answer'))
  })

  // Protects the completeness flag: an empty warning list is not a warning.
  it('is complete when the warning list is empty', () => {
    expect(readSeries(answer([], [])).isComplete).toBe(true)
  })
})

describe('toLevelCounts', () => {
  // Protects the counts: an empty level label is no level, and is counted apart.
  it('counts a series with an empty level as unindexed', () => {
    const counts = toLevelCounts(answer([{ metric: { level: '' }, value: [0, '3'] }]))

    expect(counts).toEqual({ counts: {}, total: 3, unindexed: 3, isComplete: true })
  })
})

describe('metricValues', () => {
  // Protects the listed values: an empty one is not offered.
  it('leaves out an empty value', () => {
    expect(metricValues([{ metric: { a: '', b: 'x' } }], ['a', 'b'])).toEqual(['x'])
  })
})

describe('labelValues', () => {
  // Protects the report of a failed or malformed label answer.
  it.each([
    ['a failed status', { status: 'error' }],
    ['data that is no list', { status: 'success', data: 'x' }]
  ])('fails on %s', (_name, body) => {
    expect(() => labelValues(body)).toThrow(new Error('unexpected answer'))
  })
})
