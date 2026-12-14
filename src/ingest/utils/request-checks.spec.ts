/**
 * The header checks of a request.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { isAllowedOrigin, isReadableMediaType } from './request-checks'

describe('isReadableMediaType', () => {
  it.each(['application/json', 'text/plain', ' Application/JSON ; charset=utf-8'])(
    'reads %s',
    (type) => {
      expect(isReadableMediaType(type)).toBe(true)
    }
  )

  it.each([undefined, '', 'text/html', 'application/jsonp', 'multipart/form-data; a=text/plain'])(
    'does not read %s',
    (type) => {
      expect(isReadableMediaType(type)).toBe(false)
    }
  )
})

describe('isAllowedOrigin', () => {
  const own = (origin: string, host: string): boolean =>
    isAllowedOrigin({ origin, host, secFetchSite: undefined }, undefined)

  it.each([
    ['https://app.example', 'app.example'],
    ['https://app.example', 'APP.example:443'],
    ['http://app.example', 'app.example:80'],
    ['http://localhost:3000', 'localhost:3000'],
    ['http://[::1]:3000', '[::1]:3000']
  ])('takes %s as the origin of %s', (origin, host) => {
    expect(own(origin, host)).toBe(true)
  })

  it.each([
    ['https://app.example', 'other.example'],
    ['https://app.example:8443', 'app.example'],
    ['https://app.example/', 'app.example'],
    ['https://user@app.example', 'app.example'],
    ['null', 'app.example'],
    ['https://app.example', ''],
    ['https://app.example', 'app.example/x'],
    ['https://app.example', 'evil.example@app.example'],
    ['https://app.example', 'app.example:99999']
  ])('does not take %s as the origin of %j', (origin, host) => {
    expect(own(origin, host)).toBe(false)
  })

  it.each([
    ['same-origin', true],
    ['same-site', true],
    ['cross-site', false],
    ['none', false],
    ['', false]
  ])('answers for Sec-Fetch-Site %j', (secFetchSite, allowed) => {
    expect(isAllowedOrigin({ origin: undefined, secFetchSite, host: 'a' }, undefined)).toBe(allowed)
  })

  it.each([
    ['https://shop.example', true],
    ['https://other.example', false],
    [undefined, false]
  ])('answers a cross-site fetch from %j against the listed origins', (origin, allowed) => {
    const request = { origin, secFetchSite: 'cross-site', host: 'a' }

    expect(isAllowedOrigin(request, ['https://shop.example'])).toBe(allowed)
  })

  it('refuses a cross-site fetch of the own origin when no origin is listed', () => {
    const request = { origin: 'https://a', secFetchSite: 'cross-site', host: 'a' }

    expect(isAllowedOrigin(request, undefined)).toBe(false)
  })
})
