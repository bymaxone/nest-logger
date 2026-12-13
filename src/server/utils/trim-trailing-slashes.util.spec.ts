/**
 * Pins the trailing slash trim of the base URLs.
 *
 * Layer: server, tests.
 */
import { trimTrailingSlashes } from './trim-trailing-slashes.util'

describe('trimTrailingSlashes', () => {
  it.each([
    ['', ''],
    ['/', ''],
    ['///', ''],
    ['http://loki:3100', 'http://loki:3100'],
    ['http://loki:3100/', 'http://loki:3100'],
    ['http://loki:3100/gw//', 'http://loki:3100/gw'],
    ['/a//b', '/a//b']
  ])('trims %j to %j', (input, expected) => {
    expect(trimTrailingSlashes(input)).toBe(expected)
  })

  it('takes time in proportion to the text when a run of slashes does not end it', () => {
    const text = `h${'/'.repeat(100_000)}a`
    const started = performance.now()

    expect(trimTrailingSlashes(text)).toBe(text)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})
