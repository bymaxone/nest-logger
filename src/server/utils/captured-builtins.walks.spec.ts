/**
 * Verifies, by assertion, that the captured built-ins module loads with every guarded built-in found
 * intact, and that its two walks over a text end. Each case evaluates the module itself, so that a
 * module that fails to load fails an assertion, and so that `exec` can be replaced before it is captured.
 *
 * Layer: server/utils, tests.
 */

type Walks = typeof import('./captured-builtins.util')

/** The module evaluated again, inside the case that calls this. */
function evaluated(): Walks {
  let loaded: Walks | undefined
  jest.isolateModules(() => {
    loaded = jest.requireActual<Walks>('./captured-builtins.util')
  })
  return loaded as Walks
}

describe('the captured built-ins module', () => {
  /**
   * Given a runtime in which no built-in was replaced
   * When the module is evaluated and asked whether the guarded built-ins are intact
   * Then it loads without throwing and answers that they are
   */
  it('loads, and finds every guarded built-in intact', () => {
    let intact: boolean | undefined

    expect(() => {
      intact = evaluated().pinoBuiltinsIntact()
    }).not.toThrow()
    expect(intact).toBe(true)
  })

  /**
   * Given a text whose only occurrence of the search starts at index one
   * When every occurrence is replaced
   * Then that occurrence is replaced too
   */
  it('replaces an occurrence that starts at index one', () => {
    expect(evaluated().replaceAllText('xa', 'a', '-')).toBe('x-')
  })

  /**
   * Given an `exec`, in place before the module captures it, that answers with an empty match three
   * times and then with none
   * When every match is collected
   * Then none is collected, because the first empty match ends the walk
   */
  it('collects nothing from a pattern whose first match is empty', () => {
    const real = RegExp.prototype.exec
    let left = 3
    RegExp.prototype.exec = function (this: RegExp, text: string): RegExpExecArray | null {
      if (this.source !== 'walk-probe') return real.call(this, text)
      left -= 1
      return left < 0
        ? null
        : (Object.assign([''], { index: 0, input: text }) as unknown as RegExpExecArray)
    }
    try {
      expect(evaluated().allMatches(/walk-probe/g, 'abc')).toEqual([])
    } finally {
      RegExp.prototype.exec = real
    }
  })
})
