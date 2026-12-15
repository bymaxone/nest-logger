/**
 * What the browser text cleaning removes and keeps, in what order, and that it stays linear.
 *
 * Layer: shared, tests.
 */
import { cut, oneLine, plain, scrub, stack } from './clean'

const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1In0', 'c2lnbmF0dXJl'].join('.')

describe('scrub', () => {
  it.each([
    ['GET https://a.example/p?token=1 failed', 'GET https://a.example/p[REDACTED] failed'],
    ['see /reset#frag', 'see /reset[REDACTED]'],
    ['Authorization: Bearer abc.def', 'Authorization: Bearer [REDACTED]'],
    ['authorization: BEARER   abc', 'authorization: BEARER   [REDACTED]'],
    [`token ${JWT} sent`, 'token [REDACTED] sent'],
    [`value=${JWT}`, 'value=[REDACTED]'],
    ['plain text stays', 'plain text stays'],
    ['two eyJ parts.only', 'two eyJ parts.only']
  ])('%j becomes %j', (input, output) => {
    expect(scrub(input)).toBe(output)
  })

  it.each([
    ['xeyJa.b.c', 'x[REDACTED]'],
    ['id=abc eyJa.b.c', 'id=abc [REDACTED]'],
    ['eyJa.b', 'eyJa.b'],
    ['abc.d.e', 'abc.d.e'],
    ['a.b.c.', 'a.b.c.'],
    ['...', '...']
  ])(
    '%j becomes %j, a token cut where its eyJ begins and only when it has two dots',
    (input, output) => {
      expect(scrub(input)).toBe(output)
    }
  )

  it('treats a token that follows a dotless eyJ run as one token', () => {
    expect(scrub(`eyJx ${JWT}`)).toBe('eyJx [REDACTED]')
  })

  it.each([
    ['eyJ'.repeat(90_000)],
    [`${'eyJ.'.repeat(60_000)}x`],
    ['bearer '.repeat(40_000)],
    ['?'.repeat(250_000)],
    ['a?'.repeat(125_000)]
  ])('scans %# of 250,000 characters in linear time', (text) => {
    const started = process.hrtime.bigint()
    scrub(text)
    expect(Number(process.hrtime.bigint() - started) / 1e6).toBeLessThan(1000)
  })
})

describe('plain', () => {
  it('makes a break a space and removes the other controls', () => {
    expect(plain('a\nb\rc\td e\u0085f\u0000g‮h\u007fi')).toBe('a b c d e fghi')
  })
})

describe('cut', () => {
  it('keeps at most max units', () => {
    expect(cut('abcdef', 3)).toBe('abc')
  })

  it('never leaves half of a surrogate pair', () => {
    expect(cut('ab\u{1F600}', 3)).toBe('ab')
    expect(cut('ab\u{1F600}', 4)).toBe('ab\u{1F600}')
  })
})

describe('oneLine', () => {
  it('scrubs before it cuts, so a cut cannot split a secret past its pattern', () => {
    const text = `${'x'.repeat(2)} Bearer ${'s'.repeat(500)}`
    expect(oneLine(text, 20)).toBe('xx Bearer [REDACTED]'.slice(0, 20))
    expect(oneLine(text, 20)).not.toContain('sss')
  })

  it('scrubs a token whose second dot lies beyond the cut, which the cut part alone would not show', () => {
    const token = `eyJhbGciOiJIUzI1NiJ9.${'p'.repeat(40)}.${'s'.repeat(40)}`

    expect(oneLine(`t=${token}`, 30)).toBe('t=[REDACTED]')
  })

  it('removes controls after the scrub, so a break cannot hide a secret from it', () => {
    expect(oneLine('a\nhttps://x/p?t=1', 100)).toBe('a https://x/p[REDACTED]')
  })

  it('looks at no more than four times the limit of a long text', () => {
    expect(oneLine('é'.repeat(1_000_000), 10)).toBe('é'.repeat(10))
  })
})

describe('oneLine of a text longer than it looks at', () => {
  it('scrubs a token whose end lies beyond what it looks at', () => {
    const token = `eyJhbGciOiJIUzI1NiJ9.${'p'.repeat(60)}.${'s'.repeat(40)}`

    expect(oneLine(`${'x'.repeat(55)}${token}`, 20)).not.toContain('eyJ')
    expect(oneLine(`${'x'.repeat(10)}${token}`, 20)).toBe(`${'x'.repeat(10)}[REDACTED]`)
  })

  it('does not look past four times the limit, so what follows a censored run is not seen', () => {
    expect(oneLine(`Bearer ${'x'.repeat(200)} tail`, 30)).toBe('Bearer [REDACTED]')
  })
})

describe('what the server would still recognise after a cut', () => {
  // A header written with a space or a line break in it does not start with `eyJ`, and a control
  // inside `eyJ` hides it until the control is gone; the server finds both, and the cut must not
  // leave it a header and a payload with no second dot.
  const payload = 'b'.repeat(1_600)
  const spaced = `${Buffer.from('{\n"alg":"HS256"}').toString('base64url')}.${payload}.c2ln`
  const split = `eyJ\u0000hbGciOiJIUzI1NiJ9.${payload}.c2ln`

  // The header with a break in it is cut by the look-ahead, so the stack ends there; the token with a
  // control in it ends inside the look-ahead, so the next line is read and kept.
  it.each([
    ['a header with a line break in it', spaced, 'Error: [REDACTED]'],
    ['a control inside eyJ', split, 'Error: [REDACTED]\n    at f']
  ])('censors a token cut before its second dot: %s', (_case, token, lines) => {
    expect(oneLine(`Error: ${token}`, 1_024)).toBe('Error: [REDACTED]')
    expect(stack(`Error: ${token}\n    at f`, 50, 1_024)).toBe(lines)
  })

  it('censors a token whose control is removed before the scrub looks for it', () => {
    expect(oneLine(`t=eyJ\u0000hbGciOiJIUzI1NiJ9.${'p'.repeat(20)}.${'s'.repeat(20)}`, 200)).toBe(
      't=[REDACTED]'
    )
  })

  it('never returns more than the limit, though the censor is longer than the run it replaces', () => {
    expect(oneLine(`${'m'.repeat(1_019)} a.bx tail`, 1_024)).toHaveLength(1_024)
    expect(oneLine(`${'x'.repeat(60)} a.b tail more`, 64).length).toBeLessThanOrEqual(64)
    expect(stack(`${'x'.repeat(60)} a.b tail more`, 50, 64).length).toBeLessThanOrEqual(64)
  })

  it('keeps a text that is exactly as long as the limit, though it ends in a dotted run', () => {
    const text = `see ${'x'.repeat(10)}.${'y'.repeat(10)}`
    expect(oneLine(text, text.length)).toBe(text)
    expect(stack(text, 50, text.length)).toBe(text)
  })

  it('censors the dotted run a cut leaves at the end, not a run that is whole', () => {
    expect(oneLine(`see ${'x'.repeat(20)}.${'y'.repeat(20)}`, 30)).toBe('see [REDACTED]')
    expect(oneLine(`see ${'x'.repeat(20)}.${'y'.repeat(20)} end`, 100)).toBe(
      `see ${'x'.repeat(20)}.${'y'.repeat(20)} end`
    )
    expect(oneLine(`see ${'x'.repeat(40)}`, 30)).toBe(`see ${'x'.repeat(26)}`)
  })
})

describe('stack', () => {
  it('censors a token whose second dot lies past the look-ahead', () => {
    const token = `eyJa.${'b'.repeat(40_000)}.c`
    expect(stack(`Error: ${token}\n    at f`, 50, 8192)).toBe('Error: [REDACTED]')
  })

  it('censors a token whose first dot lies past the look-ahead', () => {
    expect(stack(`Error: eyJ${'a'.repeat(40_000)}.b.c`, 50, 8192)).toBe('Error: [REDACTED]')
  })

  it('keeps the first lines, each cleaned', () => {
    const lines = Array.from({ length: 60 }, (_, at) => `at f${at} (https://x/y.js?v=${at}:1:1)`)
    const result = stack(lines.join('\n'), 50, 8192).split('\n')
    expect(result).toHaveLength(50)
    expect(result[0]).toBe('at f0 (https://x/y.js[REDACTED]')
  })

  it('does not look past four times the limit, so a line after a censored run is not seen', () => {
    expect(stack(`Bearer ${'x'.repeat(100)}\nnext`, 50, 20)).toBe('Bearer [REDACTED]')
  })

  it('cuts to the character limit after the scrub', () => {
    expect(stack(`${'a'.repeat(100)}\nb`, 50, 10)).toBe('a'.repeat(10))
  })

  it('removes a control inside a line and keeps the line break itself', () => {
    expect(stack('a\u0000b\nc\r', 50, 100)).toBe('ab\nc ')
  })
})
