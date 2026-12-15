/**
 * Verifies which parts are decoded in the search for a header, and the shortest header found.
 *
 * Layer: server/utils, tests.
 */
import { tokenHeaderStart } from './token-header.util'

/** How many times a part was decoded while its header was looked for. */
function decodesOf(part: string): number {
  const decode = jest.spyOn(Buffer, 'from')
  tokenHeaderStart(part)
  const count = decode.mock.calls.length
  decode.mockRestore()

  return count
}

describe('tokenHeaderStart, the shortest header', () => {
  const header = Buffer.from('{"alg":').toString('base64url')

  it('finds a header of ten characters', () => {
    expect(header).toHaveLength(10)
    expect(tokenHeaderStart(header)).toBe(0)
    expect(tokenHeaderStart(`abcd=${header}`)).toBe(5)
  })

  it('finds none in nine of them', () => {
    expect(tokenHeaderStart(header.slice(0, 9))).toBe(-1)
  })

  // A text of many short parts costs a scan of it, and no decoding.
  it('decodes ten characters at each alignment and nine not at all', () => {
    expect(decodesOf(header)).toBe(4)
    expect(decodesOf(header.slice(0, 9))).toBe(0)
    expect(decodesOf(`ewog=${header.slice(0, 9)}`)).toBe(0)
  })

  // The pattern that skips short pieces must not overflow the regex stack on a very long one.
  it('reads a piece of ten million characters', () => {
    expect(tokenHeaderStart('ey'.repeat(5_000_000))).toBe(-1)
    expect(tokenHeaderStart(`${'ey'.repeat(5_000_000)}=${header}`)).toBe(10_000_001)
  })
})
