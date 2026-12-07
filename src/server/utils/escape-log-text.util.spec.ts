/**
 * Asserts that toSingleLineMessage escapes line terminators, ESC and other control characters but keeps
 * tabs and ordinary text, that escapeControlCharacters keeps newlines and escapes carriage return, and that
 * toBoundedMessage escapes line breaks before cutting at the limit, and that escapeJsonLine escapes what JSON
 * leaves raw without changing what the line parses to.
 * Layer: server/utils, tests.
 */
import {
  toBoundedMessage,
  escapeControlCharacters,
  escapeJsonLine,
  toSingleLineMessage
} from './escape-log-text.util'

/*
 * SECURITY. These helpers are the boundary between log text and a terminal.
 * Characters are built with String.fromCharCode rather than written as escapes
 * so the test source itself stays free of control bytes.
 */
const ch = (code: number): string => String.fromCharCode(code)

const NUL = ch(0x00)
const BACKSPACE = ch(0x08)
const TAB = ch(0x09)
const VTAB = ch(0x0b)
const FORM_FEED = ch(0x0c)
const ESC = ch(0x1b)
const DEL = ch(0x7f)
const C1_NEL = ch(0x85)
const C1_TOP = ch(0x9f)
const NBSP = ch(0xa0)
const LINE_SEPARATOR = ch(0x2028)
const PARAGRAPH_SEPARATOR = ch(0x2029)

describe('escape-log-text util', () => {
  describe('toSingleLineMessage()', () => {
    /*
     * Every character a terminal treats as "next line" must collapse to the
     * readable two-character sequence, including the C1 and Unicode ones that
     * the JavaScript line-terminator set alone would miss.
     */
    it('turns every line terminator into the literal escape', () => {
      const forged = [
        'a\rb',
        'a\nb',
        `a${C1_NEL}b`,
        `a${LINE_SEPARATOR}b`,
        `a${PARAGRAPH_SEPARATOR}b`
      ]

      expect(forged.map(toSingleLineMessage)).toEqual(['a\\nb', 'a\\nb', 'a\\nb', 'a\\nb', 'a\\nb'])
    })

    /*
     * SECURITY — ESC is what makes ANSI sequences work: `ESC E` is NEL (next
     * line) and `ESC [` opens a control sequence. Escaping the byte disarms
     * every sequence built on it, which pinning newlines alone does not.
     */
    it('disarms ANSI escape sequences', () => {
      expect(toSingleLineMessage(`fail${ESC}E[12:00:00.000] INFO: FORGED`)).toBe(
        'fail\\u001bE[12:00:00.000] INFO: FORGED'
      )
    })

    /*
     * The remaining control characters that move or overwrite the cursor.
     * NUL also pins the zero-padding of the hex escape.
     */
    it('escapes the other cursor-moving control characters', () => {
      expect(toSingleLineMessage(`${NUL}${BACKSPACE}${VTAB}${FORM_FEED}${DEL}${C1_TOP}`)).toBe(
        '\\u0000\\u0008\\u000b\\u000c\\u007f\\u009f'
      )
    })

    /*
     * TAB moves horizontally, so it cannot forge a line, and callers align text
     * with it — it must survive. The characters immediately outside each
     * escaped range must survive too, or the ranges are wrong.
     */
    it('leaves safe characters untouched', () => {
      expect(toSingleLineMessage(`a${TAB}b ~${NBSP}z`)).toBe(`a${TAB}b ~${NBSP}z`)
    })

    /*
     * The replacement is global: one sanitized break is not enough when the
     * caller supplies several.
     */
    it('replaces every occurrence, not just the first', () => {
      expect(toSingleLineMessage('a\nb\nc')).toBe('a\\nb\\nc')
    })

    /*
     * Ordinary text must be handed over byte-for-byte — the guard against a
     * normalization that quietly rewrites messages.
     */
    it('returns single-line text unchanged', () => {
      expect(toSingleLineMessage('Payment failed for order 123')).toBe(
        'Payment failed for order 123'
      )
    })
  })

  describe('escapeControlCharacters()', () => {
    /*
     * A stack trace is legitimately multi-line, and `pino-pretty` prints it raw.
     * Newlines stay; everything that can drive the terminal is escaped.
     */
    it('keeps newlines and escapes control characters', () => {
      expect(escapeControlCharacters(`Error: boom${ESC}[2J\n    at app (/srv/a.ts:1:1)`)).toBe(
        'Error: boom\\u001b[2J\n    at app (/srv/a.ts:1:1)'
      )
    })

    /*
     * CR alone returns the cursor to column zero and overwrites the line just
     * drawn — it forges as effectively as LF and must not be treated as a
     * legitimate line break here.
     */
    it('escapes a carriage return', () => {
      expect(escapeControlCharacters('a\rb')).toBe('a\\u000db')
    })

    /*
     * Every escaped range of the multiline set, asserted separately. Stryker
     * ignores static initializers, so a range deleted from this regex would
     * otherwise leave the suite green — verified by removing them by hand.
     */
    it('escapes each range of the multiline set', () => {
      expect(escapeControlCharacters(`${NUL}${BACKSPACE}`)).toBe('\\u0000\\u0008')
      expect(escapeControlCharacters(`${VTAB}${ESC}`)).toBe('\\u000b\\u001b')
      expect(escapeControlCharacters(`${DEL}${C1_NEL}${C1_TOP}`)).toBe('\\u007f\\u0085\\u009f')
      expect(escapeControlCharacters(`${LINE_SEPARATOR}${PARAGRAPH_SEPARATOR}`)).toBe(
        '\\u2028\\u2029'
      )
    })

    /*
     * Indentation in a stack must survive.
     */
    it('keeps tabs and ordinary text', () => {
      expect(escapeControlCharacters(`at app${TAB}(/srv/a.ts:1:1)`)).toBe(
        `at app${TAB}(/srv/a.ts:1:1)`
      )
    })
  })
})

describe('toBoundedMessage', () => {
  it('escapes the line breaks first and then cuts, so the limit counts what is written', () => {
    const bounded = toBoundedMessage('a\nb'.repeat(16_384))

    expect(bounded).toHaveLength(16_384 + '…[truncated]'.length)
    expect(bounded).not.toContain('\n')
    expect(bounded.endsWith('…[truncated]')).toBe(true)
  })

  it('leaves a message within the limit exactly as the single-line escaping writes it', () => {
    expect(toBoundedMessage('fail\nnext')).toBe(toSingleLineMessage('fail\nnext'))
    expect(toBoundedMessage('x'.repeat(16_384))).toBe('x'.repeat(16_384))
  })
})

describe('a lone surrogate', () => {
  const LONE_HIGH = '\ud800'
  const LONE_LOW = '\udc00'
  const PAIR = '\ud83d\ude00'

  it.each([
    ['toSingleLineMessage', toSingleLineMessage],
    ['escapeControlCharacters', escapeControlCharacters]
  ])('is escaped by %s, the code unit as it is, and a pair is kept', (_name, escape) => {
    expect(escape(`a${LONE_HIGH}b${LONE_LOW}c`)).toBe('a\\ud800b\\udc00c')
    expect(escape(`a${PAIR}b`)).toBe(`a${PAIR}b`)
  })

  it('is escaped next to a pair, which is not split', () => {
    expect(toSingleLineMessage(`${PAIR}${LONE_HIGH}${PAIR}`)).toBe(`${PAIR}\\ud800${PAIR}`)
  })
})

describe('escapeJsonLine', () => {
  const RAW = [DEL, ch(0x80), C1_NEL, C1_TOP, LINE_SEPARATOR, PARAGRAPH_SEPARATOR].join('')

  /*
   * The escape has to be one JSON reads back: the line changes, the record does not.
   */
  it('writes every one of them as a four-digit escape that parses back to it', () => {
    const line = JSON.stringify({ [RAW]: RAW })
    const escaped = escapeJsonLine(line)

    const ESCAPED = ['007f', '0080', '0085', '009f', '2028', '2029']
      .map((code) => `${ch(92)}u${code}`)
      .join('')
    expect(escaped).toBe(`{"${ESCAPED}":"${ESCAPED}"}`)
    expect(JSON.parse(escaped)).toStrictEqual({ [RAW]: RAW })
  })

  it('leaves the neighbours of the ranges, the escapes of JSON and the newline of the line', () => {
    const line = `${JSON.stringify({ msg: `~${NBSP}${ch(0x2027)}${ch(0x202a)}${ESC}` })}\n`

    expect(escapeJsonLine(line)).toBe(line)
  })
})
