/**
 * Pins the fake store the admin specs share, so that they are written against the store's shapes.
 *
 * Layer: server, tests. The admin subpath.
 */
import { rangeAnswer } from './test-support'

describe('rangeAnswer', () => {
  // Protects the specs from a fake that drifts from the documented `query_range` answer of Loki.
  it('answers in the shape of a successful query_range over streams', () => {
    const answer = rangeAnswer({ labels: { level: 'info' }, values: [['1', 'a']] })

    expect(answer).toEqual({
      status: 'success',
      data: {
        resultType: 'streams',
        result: [{ stream: { level: 'info' }, values: [['1', 'a']] }]
      }
    })
  })
})
