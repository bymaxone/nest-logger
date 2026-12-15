/**
 * What the text scrubbing removes, what it leaves, and that it stays linear.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { GROWTH_LIMIT, growth } from '../../server/__tests__/growth'
import { cleanLine, cleanStack, scrubSecrets } from './clean-text'

const C = '[X]'

/** How many characters of the text were handed to the base64 decoder while it was scrubbed. */
function decodedCharacters(text: string): number {
  const decode = jest.spyOn(Buffer, 'from')
  scrubSecrets(text, C)
  const total = decode.mock.calls.reduce(
    (sum, [value]) => sum + (typeof value === 'string' ? value.length : 0),
    0
  )
  decode.mockRestore()

  return total
}
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1In0', 'c2ln'].join('.')

describe('scrubSecrets', () => {
  it.each([
    ['https://a.example/p?t=1 next', 'https://a.example/p[X] next'],
    ['https://a.example/p#frag', 'https://a.example/p[X]'],
    ['/reset?abc', '/reset[X]'],
    ['q?key=1', 'q[X]'],
    ['at run (https://a.example/a.js?v=9:12:34)', 'at run (https://a.example/a.js[X]'],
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

  it.each(['?', 'a/?', '.eyJ', 'eyJ.', 'ey', 'ewog.', 'Bearer ', ':1'])(
    'takes a long run of %j in linear time',
    (part) => {
      expect(growth((size) => scrubSecrets(part.repeat(size), C), 2_500)).toBeLessThan(GROWTH_LIMIT)
      // Counted rather than timed: no more of the text is decoded than the four alignments read.
      expect(decodedCharacters(part.repeat(100_000))).toBeLessThanOrEqual(4 * part.length * 100_000)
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

describe('a token whose header is not written compactly', () => {
  // A header is a JSON object, so what surrounds its `{` decides how its base64 starts.
  const headers = [
    '{"alg":"HS256"}',
    '{ "alg":"HS256"}',
    '{  "alg":"HS256"}',
    '{\n"alg":"HS256"}',
    '{\n  "alg":"HS256"}',
    '{\t"alg":"HS256"}',
    '{\r\n    "alg":"HS256"}',
    ' {"alg":"HS256"}',
    '\t{"alg":"HS256"}',
    '\n{"alg":"HS256"}',
    '\r\n{"alg":"HS256"}',
    '  {"alg":"HS256"}',
    '\ufeff{"alg":"HS256"}',
    '\ufeff {\r\n"Alg":"HS256"}',
    // Nothing limits the blanks JSON allows, nor the name of a first key.
    `{${' '.repeat(20)}"alg":"HS256"}`,
    `${' '.repeat(5_000)}{"alg":"HS256"}`,
    '{"_a":1,"alg":"HS256"}',
    '{"$a":1,"alg":"HS256"}',
    '{".a":1,"alg":"HS256"}',
    '{"\u{1f4a9}":1,"alg":"HS256"}',
    '{"":1,"alg":"HS256"}',
    '{"alg" :"HS256"}',
    '{"alg"\t\r\n:"HS256"}'
  ]
  const url = (text: string): string => Buffer.from(text).toString('base64url')
  const standard = (text: string): string => Buffer.from(text).toString('base64')
  // `?>` and `??` put `+` and `/` of the standard alphabet in the parts.
  const forms: ReadonlyArray<readonly [string, (text: string) => string]> = [
    ['base64url', url],
    ['base64url with padding', (text) => url(text) + standard(text).replace(/[^=]/g, '')],
    ['base64', standard]
  ]
  const payload = '{"sub":"u>??>??~"}'

  it.each(headers.flatMap((header) => forms.map(([form, encode]) => [header, form, encode])))(
    '10: censors a token with the header %j in %s',
    (header, _form, encode) => {
      const write = encode as (text: string) => string
      const token = [write(header as string), write(payload), write('signature?>')].join('.')

      expect(scrubSecrets(`sess-${token} end`, C)).toBe('sess-[X] end')
    }
  )

  it('10: finds the header after what only starts like one in its segment', () => {
    expect(scrubSecrets(`keyAgent-${JWT}`, C)).toBe('keyAgent-[X]')
  })

  // A compact beginning is enough on its own, whatever the header holds.
  it.each(['{"typ":"x"}', '{"user":1}'])('censors three parts that begin compactly: %j', (text) => {
    const value = `id=${Buffer.from(text).toString('base64url')}.e30.sig`

    expect(scrubSecrets(value, C)).toBe(`id=${C}`)
  })

  // The two headers start at different alignments, the second found after the first in one layout
  // and before it in another, and in the last the first starts the part. The earlier one wins.
  it('censors from a header that follows a padding sign', () => {
    const header = Buffer.from('{ "alg":0}').toString('base64url')

    expect(scrubSecrets(`ab=${header}.e30.sig`, C)).toBe(`ab=${C}`)
  })

  it.each([
    ['A', 'AAA'],
    ['A', 'A'],
    ['', '']
  ])('censors from the first of two headers, after %j and %j apart', (before, between) => {
    const header = Buffer.from('{ "alg":0}').toString('base64url')

    expect(scrubSecrets(`${before}${header}${between}${header}.e30.sig`, C)).toBe(`${before}${C}`)
  })

  // Every JSON Web Token header names its algorithm, so what names none is not one.
  it.each([
    '{ "typ":"x"}',
    '{ "algo":1}',
    '{ "note":"alg"}',
    '{ "a":["alg"]}',
    'alg {"a":1}',
    '"alg": { "a":1}'
  ])('leaves three parts whose first decodes to %j', (text) => {
    const value = `${Buffer.from(text).toString('base64url')}.e30.sig`

    expect(scrubSecrets(value, C)).toBe(value)
  })

  // A `=` ends what the base64 decoder reads, so what follows it is read on its own.
  it.each(['token=', 'a==', 'a=b='])('10: censors a token written after %j', (before) => {
    expect(scrubSecrets(`${before}${JWT} end`, C)).toBe(`${before}[X] end`)
  })

  // The largest body the options allow is what one field can hold. `e3t7` is `{{{`, `ICAg` blanks.
  it.each(['ey', 'e3t7', 'ICAg', 'eyAg', 'a='])(
    'looks for a header in 262,144 characters of %j in time',
    (part) => {
      const value = `${part.repeat(Math.ceil(262_144 / part.length))}..`

      expect(scrubSecrets(value, C)).toBe(value)
      // Counted rather than timed, as the cost is the decoding: four alignments read the text once each.
      expect(decodedCharacters(value)).toBeLessThanOrEqual(4 * value.length)
    }
  )
})

describe('what follows a censored query', () => {
  // A frame's line and column and a value's own digits are the same bytes, so only constants stay.
  it.each([
    ['https://app.example/reset?password=user:123456', 'https://app.example/reset[X]'],
    ['https://a.example/b?token=abc:42', 'https://a.example/b[X]'],
    ['https://a.example/b?x=1#frag:77', 'https://a.example/b[X]']
  ])('keeps nothing of %s', (input, output) => {
    expect(scrubSecrets(input, C)).toBe(output)
  })

  it('keeps nothing of a value, and what follows the censor is a constant', () => {
    const alphabet = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', ':', ')', '#', 'k', 'z']
    let seed = 20_260_615
    const next = (): number => {
      seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296

      return seed
    }
    const value = (): string => {
      const length = 3 + (next() % 12)
      let secret = ''
      for (let at = 0; at < length; at += 1) secret += alphabet[next() % alphabet.length]

      return secret
    }
    for (let round = 0; round < 3000; round += 1) {
      const secret = value()
      const other = value()
      const shapes = [`?p=${secret}`, `?${secret}=1`, `#${secret}`, `?a=1&p=${secret}`]
      const otherShapes = [`?p=${other}`, `?${other}=1`, `#${other}`, `?a=1&p=${other}`]
      for (const [at, shape] of shapes.entries()) {
        // What follows the censor is a constant: two values of one shape leave the same text.
        for (const tail of ['', ')', ':12:34)', `${other})`]) {
          expect(scrubSecrets(`at f (https://a.example/a.js${shape}${tail}`, C)).toBe(
            scrubSecrets(`at f (https://a.example/a.js${otherShapes[at]}${tail}`, C)
          )
        }
      }
      for (const shape of shapes) {
        const out = scrubSecrets(`at f (https://a.example/a.js${shape}:12:34)`, C)
        for (let at = 0; at + 3 <= secret.length; at += 1) {
          const piece = secret.slice(at, at + 3)
          // The suffix the text itself adds (`[X]`, `)`) is not a value.
          if (/^[)\]X[]+$/.test(piece)) continue
          expect(out.replace('https://a.example/a.js', '')).not.toContain(piece)
        }
      }
    }
  })
})

describe('what only looks like a secret', () => {
  // `eyA`, `eyJ` and `ew` stand inside ordinary names of a stack.
  it.each([
    'key=value?yes',
    'a=?x',
    'see a/b?',
    'a.eyJ.b',
    'at this.keyAgent.items.map',
    'surveyAnswers.items.map',
    'rewoven.items.map',
    'this.keyIndex.items.map',
    'journeyKind.items.map',
    'this.keyListener.handlers.map',
    'ICache.DQueue.CSSRule'
  ])('leaves %s', (input) => {
    expect(scrubSecrets(input, C)).toBe(input)
  })

  it('keeps what stands before a token in its own segment', () => {
    expect(scrubSecrets(`sess-${JWT}`, C)).toBe('sess-[X]')
  })

  it('makes a space of a carriage return inside a line of a stack', () => {
    expect(cleanStack('a\rb\r\nc', C, { stackLines: 9, stackLength: 99 }).stack).toBe('a b\nc')
  })
})
