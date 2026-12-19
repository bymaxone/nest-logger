/**
 * Pins the `authorization` option of LokiDestination: what is refused at construction and what is
 * still delivered.
 * Layer: server, tests. The loki subpath.
 */
import { LokiDestination } from './loki.destination'

function okFetch(): {
  fetch: jest.Mock<Promise<Response>, [string, { headers: Record<string, string> }]>
} {
  const fetch = jest.fn<Promise<Response>, [string, { headers: Record<string, string> }]>(
    async () => new Response(null, { status: 204 })
  )
  return { fetch }
}

const line = (level: string): string =>
  `{"level":"${level}","time":"2026-12-11T10:00:00.123Z","msg":"m"}\n`

describe('the authorization option', () => {
  const build = (authorization: string): LokiDestination =>
    new LokiDestination({ url: 'http://loki:3100', authorization, labels: { service: 'api' } })

  // The deadline bounds this one 80,000-tab input; it does not measure how the time scales with length.
  it('constructs within 500 ms with 80,000 tabs between two visible characters', () => {
    const value = `x${'\t'.repeat(80_000)}y`

    const started = performance.now()
    build(value)

    expect(performance.now() - started).toBeLessThan(500)
  })

  it.each([
    ['a line feed', 'Bearer a\nb'],
    ['a carriage return', 'Bearer a\rb'],
    ['a NUL', 'Bearer a\u0000b'],
    ['a unit separator', 'Bearer a\u001fb'],
    ['a DEL', 'Bearer a\u007fb'],
    ['a character above U+00FF', 'Bearer a\u20acb']
  ])(
    'refuses %s inside the value at construction, naming the option and not the value',
    (_c, value) => {
      let message = ''
      try {
        build(value)
      } catch (error) {
        message = (error as Error).message
      }

      expect(message).toBe(
        'LokiDestination option "authorization" must not hold a control character or a character above U+00FF'
      )
    }
  )

  it.each([
    ['a trailing newline', 'Bearer s3cret\n', 'Bearer s3cret'],
    ['surrounding space, tab and CRLF', ' \t\r\nBearer s3cret \t\r\n', 'Bearer s3cret'],
    ['a tab inside the value', 'Bearer a\tb', 'Bearer a\tb'],
    ['a Latin-1 letter', 'Bearer caf\u00e9', 'Bearer caf\u00e9'],
    ['the last Latin-1 character', 'Bearer a\u00ffb', 'Bearer a\u00ffb'],
    ['an empty value', '', '']
  ])('still delivers %s', async (_c, value, sent) => {
    const { fetch } = okFetch()
    const d = new LokiDestination({
      url: 'http://loki:3100',
      authorization: value,
      labels: { service: 'api' },
      fetch
    })
    d.write(line('info'))
    await d.onShutdown()

    expect(fetch.mock.calls[0]![1].headers.authorization).toBe(sent)
  })
})
