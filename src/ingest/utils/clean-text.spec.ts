/**
 * What the text scrubbing removes, what it leaves, and that it stays linear.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { cleanLine, cleanStack, scrubSecrets } from './clean-text'

const C = '[X]'
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1In0', 'c2ln'].join('.')

describe('scrubSecrets', () => {
  it.each([
    ['https://a.example/p?t=1 next', 'https://a.example/p[X] next'],
    ['https://a.example/p#frag', 'https://a.example/p[X]'],
    ['/reset?abc', '/reset[X]'],
    ['q?key=1', 'q[X]'],
    ['at run (https://a.example/a.js?v=9:12:34)', 'at run (https://a.example/a.js[X]:12:34)'],
    ['"/a?b=1"<>/c?d=2', '"/a[X]"<>/c[X]'],
    [`token ${JWT} end`, 'token [X] end'],
    [`Token=${JWT}`, 'Token=[X]'],
    [`app.${JWT}`, 'app.[X]'],
    ['Bearer abc.def', 'Bearer [X]'],
    ['authorization: BEARER\tabc123 x', 'authorization: BEARER\t[X] x'],
    ['Bearer\u00a0abc123 x', 'Bearer\u00a0[X] x'],
    ['Bearer\u2003\u3000abc123', 'Bearer\u2003\u3000[X]']
  ])('turns %s into %s', (input, output) => {
    expect(scrubSecrets(input, C)).toBe(output)
  })

  it.each([
    'why? because',
    'is it done?',
    'Did you set a#b',
    'eyJ alone',
    'eyJhbGciOiJIUzI1NiJ9.payload',
    'bearer'
  ])('leaves %s', (input) => {
    expect(scrubSecrets(input, C)).toBe(input)
  })

  it.each(['?', 'a/?', '.eyJ', 'eyJ.', 'Bearer ', ':1'])(
    'takes a long run of %j in linear time',
    (part) => {
      const started = performance.now()

      scrubSecrets(part.repeat(100_000), C)

      expect(performance.now() - started).toBeLessThan(500)
    }
  )
})

describe('cleanLine', () => {
  it('turns breaks into spaces and removes other controls', () => {
    expect(cleanLine('a\tb\nc\vd\fe\rf\u0085g h i', C)).toBe('a b c d e f g h i')
    expect(cleanLine('a\u0000b\u001bc\u007fd\u009be‮f⁦g‎h', C)).toBe('abcdefgh')
    expect(cleanLine('café 漢字 👍', C)).toBe('café 漢字 👍')
  })

  it('scrubs what a control was splitting', () => {
    expect(cleanLine('Bear\u0000er abc', C)).toBe('Bearer [X]')
  })
})

describe('cleanStack', () => {
  const limits = { stackLines: 3, stackLength: 40 }

  it('keeps lines and cleans each', () => {
    expect(cleanStack('a\r\nb\u0000\nBearer zz', C, limits)).toEqual({
      stack: 'a\nb\nBearer [X]',
      truncated: false
    })
  })

  it('says it cut by lines and by characters', () => {
    expect(cleanStack('1\n2\n3\n4', C, limits)).toEqual({ stack: '1\n2\n3', truncated: true })
    expect(cleanStack('a'.repeat(41), C, limits)).toEqual({
      stack: 'a'.repeat(40),
      truncated: true
    })
    expect(cleanStack('a'.repeat(40), C, limits).truncated).toBe(false)
  })

  it('scrubs before it cuts, so a cut leaves no part of a secret', () => {
    const stack = `${'a'.repeat(30)} ${JWT}`

    expect(cleanStack(stack, C, limits).stack).toBe(`${'a'.repeat(30)} [X]`)
  })
})

describe('what only looks like a secret', () => {
  it.each(['key=value?yes', 'a=?x', 'see a/b?', 'a.eyJ.b'])('leaves %s', (input) => {
    expect(scrubSecrets(input, C)).toBe(input)
  })

  it('keeps what stands before a token in its own segment', () => {
    expect(scrubSecrets(`sess-${JWT}`, C)).toBe('sess-[X]')
  })

  it('makes a space of a carriage return inside a line of a stack', () => {
    expect(cleanStack('a\rb\r\nc', C, { stackLines: 9, stackLength: 99 }).stack).toBe('a b\nc')
  })
})
