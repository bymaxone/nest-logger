/**
 * Pins the replacement of a message wherever a stack holds it.
 *
 * Layer: server/utils, tests. Pure.
 */
import { hideMessageInStack, hideMessagesInStack, occurrences } from './hide-message-in-stack.util'

describe('hideMessageInStack', () => {
  /*
   * The cases of the mechanism: where the message sits in the stack and what shape it has. Each rule
   * of the function is held by at least one of them.
   */
  it.each([
    ['a message in a one-line stack', 'Error: SEC', 'SEC', '[R]', 'Error: [R]'],
    ['a message that is the whole stack', 'SEC', 'SEC', '[R]', '[R]'],
    ['a message in the first line', 'Err: a SEC b\n  at x', 'SEC', '[R]', 'Err: a [R] b\n  at x'],
    [
      'a message that repeats in the first line',
      'Err: SEC SEC\n  at x',
      'SEC',
      '[R]',
      'Err: [R] [R]\n  at x'
    ],
    [
      'a message of several lines',
      'Error: a\nSEC\nb\n    at x (f:1)',
      'a\nSEC\nb',
      '[R]',
      'Error: [R]\n    at x (f:1)'
    ],
    [
      'a message that holds a line shaped like a frame',
      'Error: x\n    at SECRET\n    at f (g:1)',
      'x\n    at SECRET',
      '[R]',
      'Error: [R]\n    at f (g:1)'
    ],
    [
      'a message that holds a frame-shaped line, repeated in the header',
      'Error: x\n  at S\nx\n  at S\n  at f',
      'x\n  at S',
      '[R]',
      'Error: [R]\n[R]\n  at f'
    ],
    [
      'a header of lines, none a frame',
      'Error: SEC\nmore SEC',
      'SEC',
      '[R]',
      'Error: [R]\nmore [R]'
    ],
    ['a header with CRLF', 'Error: SEC\r\n    at x', 'SEC', '[R]', 'Error: [R]\r\n    at x'],
    ['a tab before the frame', 'Error: SEC\n\tat x', 'SEC', '[R]', 'Error: [R]\n\tat x'],
    ['a message that is the whole header', 'SEC\n  at x', 'SEC', '[R]', '[R]\n  at x'],
    [
      'a message that fills the end of a stack with no frame',
      'Error: a\nSEC',
      'a\nSEC',
      '[R]',
      'Error: [R]'
    ],
    [
      'a replacement that holds the message',
      'Error: SEC\n  at x',
      'SEC',
      'SEC!',
      'Error: SEC!\n  at x'
    ],
    ['occurrences that overlap', 'Error: aaa\n  at x', 'aa', '[R]', 'Error: [R]\n  at x'],
    ['a message that overlaps itself', 'Error: ababa\n  at f', 'aba', '[R]', 'Error: [R]\n  at f'],
    [
      'a message that begins with a frame-shaped line',
      'Error:\n  at SEC\n  at f',
      '\n  at SEC',
      '[R]',
      'Error:[R]\n  at f'
    ],
    [
      'a message prefix of a longer word',
      'Error: SECRET\n  at x',
      'SEC',
      '[R]',
      'Error: [R]RET\n  at x'
    ]
  ])('replaces %s', (_label, stack, message, replacement, expected) => {
    expect(hideMessageInStack(stack, message, replacement)).toBe(expected)
  })

  it.each([
    [
      'a frame that holds the message',
      'Error: head\n  at SEC (f)',
      'SEC',
      'Error: head\n  at [R] (f)'
    ],
    ['a message in a frame only', 'Error: x\n  at SEC (f)', 'SEC', 'Error: x\n  at [R] (f)'],
    ['the header and a later line', 'Error: SEC\n  at SEC (f)', 'SEC', 'Error: [R]\n  at [R] (f)'],
    [
      'a cause that repeats the message',
      'Error: SEC\n  at f (g:1)\nCaused by: Error: SEC\n  at h (i:2)',
      'SEC',
      'Error: [R]\n  at f (g:1)\nCaused by: Error: [R]\n  at h (i:2)'
    ]
  ])('replaces the message in %s', (_label, stack, message, expected) => {
    expect(hideMessageInStack(stack, message, '[R]')).toBe(expected)
  })

  it.each([
    ['an empty message', 'Error: x\n  at y', ''],
    ['a stack that does not hold the message', 'Error: other', 'SEC']
  ])('leaves the stack alone for %s', (_label, stack, message) => {
    expect(hideMessageInStack(stack, message, '[R]')).toBe(stack)
  })

  /*
   * Linear work, counted rather than timed: the characters read from the stack and from the message
   * stay within a fixed number for each character of the two. A search that goes back over the stack
   * reads a number that grows with their product.
   */
  it.each([
    ['a frame-shaped line that repeats', '\n  at SEC', '\n  at SEC'.repeat(5_000), 5_000],
    [
      'a long run of one character, which overlaps itself',
      'a'.repeat(5_000),
      'a'.repeat(10_000),
      1
    ],
    [
      'a run that the last character of the message never ends',
      `${'a'.repeat(5_000)}b`,
      'a'.repeat(10_000),
      0
    ]
  ])('reads a number of characters linear in %s', (_label, message, stack, spans) => {
    let reads = 0
    /* A string seen through its length, its characters and `slice`, each character counted. */
    const counted = (text: string): string =>
      new Proxy(
        {},
        {
          get: (_target, key) => {
            if (key === 'length') return text.length
            if (key === 'slice') return (from: number, to: number) => counted(text.slice(from, to))
            reads += 1
            return text[Number(key)]
          }
        }
      ) as unknown as string

    expect(occurrences(counted(stack), counted(message))).toHaveLength(spans)
    expect(reads).toBeGreaterThanOrEqual(stack.length)
    expect(reads).toBeLessThanOrEqual(6 * (stack.length + message.length))
  })

  /*
   * The table is built for one character more than the stack has, so a message far longer than the
   * stack is read only that far: the reads follow the stack, not the message.
   */
  it('reads no more of a message than the stack can hold', () => {
    let reads = 0
    const counted = (text: string): string =>
      new Proxy(
        {},
        {
          get: (_target, key) => {
            if (key === 'length') return text.length
            if (key === 'slice') return (from: number, to: number) => counted(text.slice(from, to))
            reads += 1
            return text[Number(key)]
          }
        }
      ) as unknown as string
    const stack = 'Error: x'

    expect(occurrences(counted(stack), counted('x'.repeat(10_000)))).toHaveLength(0)
    expect(reads).toBeLessThanOrEqual(8 * (stack.length + 1))
  })

  it.each([
    [
      'a frame-shaped line that repeats',
      '\n  at SEC',
      `Error:${'\n  at SEC'.repeat(5_000)}\n  at f (g:1)`,
      `Error:${'[R]'.repeat(5_000)}\n  at f (g:1)`
    ],
    [
      'a long run of one character',
      'a'.repeat(5_000),
      `Error: ${'a'.repeat(10_000)}\n  at f (g:1)`,
      'Error: [R]\n  at f (g:1)'
    ]
  ])('hides the whole of %s', (_label, message, stack, expected) => {
    expect(hideMessageInStack(stack, message, '[R]')).toBe(expected)
  })

  it.each([
    ['abab', 'xababab\n  at f', 'x[R]\n  at f'],
    ['aabaa', 'aabaabaa\n  at f', '[R]\n  at f'],
    ['abaaba', 'abaabaaba\n  at f', '[R]\n  at f'],
    ['aab', 'aaab aab\n  at f', 'a[R] [R]\n  at f'],
    ['aabaaab', 'aabaabaaab\n  at f', 'aab[R]\n  at f'],
    ['abcabd', 'abcabcabd\n  at f', 'abc[R]\n  at f'],
    ['aaaa', 'aaaaaa\n  at f', '[R]\n  at f'],
    ['aabaaa', 'aabaaabaaa\n  at f', '[R]\n  at f'],
    ['aabaaaa', 'aabaaabaaaa\n  at f', 'aaba[R]\n  at f']
  ])('finds the occurrences of %s with the table of its prefixes', (message, stack, expected) => {
    expect(hideMessageInStack(stack, message, '[R]')).toBe(expected)
  })

  it('leaves the stack alone for a message longer than the stack, without building a table for it', () => {
    expect(hideMessageInStack('Error: x', 'x'.repeat(50_000_000), '[R]')).toBe('Error: x')
  })

  /*
   * The search is held against the plain one, indexOf from each next character, on every message and
   * every stack over two letters up to a length: a wrong failure table gives a wrong occurrence for one
   * of them, and no hand-written case has to guess which.
   */
  it('agrees with a plain search on every message and stack over two letters', () => {
    const words = (length: number): string[] =>
      Array.from({ length: 2 ** length }, (_, n) =>
        n.toString(2).padStart(length, '0').replaceAll('0', 'a').replaceAll('1', 'b')
      )
    const plain = (stack: string, message: string): string => {
      const spans: Array<[number, number]> = []
      for (let at = stack.indexOf(message); at !== -1; at = stack.indexOf(message, at + 1)) {
        const last = spans[spans.length - 1]
        if (last !== undefined && at < last[1]) last[1] = at + message.length
        else spans.push([at, at + message.length])
      }
      let result = ''
      let from = 0
      for (const [start, end] of spans) {
        result += stack.slice(from, start) + '#'
        from = end
      }
      return result + stack.slice(from)
    }
    const stacks = [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(words)
    const messages = [1, 2, 3, 4, 5, 6, 7].flatMap(words)
    const wrong = messages.flatMap((message) =>
      stacks.filter((stack) => hideMessageInStack(stack, message, '#') !== plain(stack, message))
    )

    expect(wrong).toEqual([])
  })
})

describe('hideMessagesInStack', () => {
  it.each([
    ['text before the limit', 'abcSECdef', ['SEC'], 6, 'abc[R]'],
    ['no message, a limit inside the stack', 'abcdefgh', ['SEC'], 5, 'abcde'],
    ['no message, a limit past the stack', 'abcd', ['SEC'], 50, 'abcd'],
    [
      'an occurrence that starts before the limit and ends after it',
      'abSECcdef',
      ['SEC'],
      3,
      'ab[R]'
    ],
    ['an occurrence that starts at the limit', 'abcSECdef', ['SEC'], 3, 'abc'],
    ['an occurrence that starts after the limit', 'abcdSECef', ['SEC'], 3, 'abc'],
    ['two messages', 'aXXbYYc', ['XX', 'YY'], 7, 'a[R]b[R]c'],
    ['two messages that overlap', 'aXYZb', ['XY', 'YZ'], 5, 'a[R]b'],
    ['a message inside another', 'aXYZb', ['XYZ', 'Y'], 5, 'a[R]b'],
    [
      'a second message that starts inside the first and at the limit',
      'aXYZb',
      ['XY', 'YZ'],
      2,
      'a[R]'
    ],
    ['an empty message', 'abc', ['', 'b'], 3, 'a[R]c'],
    ['a message longer than the stack', 'abc', ['abcd'], 3, 'abc'],
    ['no message', 'abc', [], 2, 'ab']
  ])('keeps %s', (_label, stack, messages, limit, expected) => {
    expect(hideMessagesInStack(stack, messages, '[R]', limit)).toBe(expected)
  })

  it('stands for the limit however much the replacement shrinks the text', () => {
    const stack = `${'ABC'.repeat(30)}tail`

    expect(hideMessagesInStack(stack, ['ABC'], '#', 10)).toBe('####')
  })
})

describe('occurrences', () => {
  /**
   * Given a message of no characters, which hideMessagesInStack filters out before it asks
   * When the occurrences are listed for it directly
   * Then the call returns, because the failure table of an empty message is empty and its loop ends
   */
  it('returns for an empty message, whose failure table has no rows to fill', () => {
    expect(Array.isArray(occurrences('abc', ''))).toBe(true)
  })

  /**
   * Given a run of one character and a message of four of them
   * When the occurrences are listed
   * Then they are one span, not one for each place the message fits
   */
  it('lists a dense run as one span', () => {
    expect(occurrences('a'.repeat(50), 'aaaa')).toEqual([[0, 50]])
  })

  /**
   * Given a message that overlaps itself, one that touches itself and one that is apart from itself
   * When the occurrences are listed
   * Then overlapping ones are one span, and touching or separate ones are two
   */
  it.each([
    ['ababa', 'aba', [[0, 5]]],
    [
      'abab',
      'ab',
      [
        [0, 2],
        [2, 4]
      ]
    ],
    [
      'abXab',
      'ab',
      [
        [0, 2],
        [3, 5]
      ]
    ],
    ['abc', 'abcd', []]
  ] as const)('lists %j for %j', (stack, message, spans) => {
    expect(occurrences(stack, message)).toEqual(spans)
  })
})

describe('occurrences beside a polluted Object.prototype', () => {
  /*
   * The search reads no index outside what it holds: a value planted at one would otherwise stand for
   * a character past the end of the message, or for a span before the first one.
   */
  it.each([
    ['the index one past the end of the message', '3', ' '],
    ['the index before the first span', '-1', [0, 99]]
  ] as const)('lists every occurrence with a value at %s', (_where, key, planted) => {
    Object.defineProperty(Object.prototype, key, { value: planted, configurable: true })
    let spans: unknown
    try {
      spans = occurrences('SEC and SEC', 'SEC')
    } finally {
      Reflect.deleteProperty(Object.prototype, key)
    }

    expect(spans).toEqual([
      [0, 3],
      [8, 11]
    ])
  })
})
