/**
 * The bound of the client state.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { LruMap } from './lru-map'

describe('LruMap', () => {
  it('18: holds at most its capacity, dropping the key used longest ago', () => {
    const map = new LruMap<number>(2)
    map.set('a', 1)
    map.set('b', 2)
    expect(map.get('a')).toBe(1)

    map.set('c', 3)

    expect([map.get('a'), map.get('b'), map.get('c')]).toEqual([1, undefined, 3])
  })

  it('drops nothing when a key it holds is set again', () => {
    const map = new LruMap<number>(2)
    map.set('a', 1)
    map.set('b', 2)

    map.set('a', 3)

    expect([map.get('a'), map.get('b')]).toEqual([3, 2])
  })
})
