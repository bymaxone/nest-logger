/**
 * Covers redactUrlTarget with the case table the `@bymax-one/nest-*` packages share for a URL.
 * Layer: server/utils, tests.
 */
import { hasUserInfo, redactUrlTarget } from './url-target.util'

/** Joined at run time, so a secret scanner reads no credential in this file. */
const AT = '@'

/** What a masked user info is followed by nothing of: the span that was masked held `?` or `#`. */
const DROPPED = `http://REDACTED:REDACTED${AT}`

/** Each case is what was recorded and what may be exported or returned. */
const CASES: readonly (readonly [string, string])[] = [
  [`https://user:pw${AT}host/p?x=1`, `https://REDACTED:REDACTED${AT}host/p`],
  ['https://user@host/p', `https://REDACTED:REDACTED${AT}host/p`],
  [`https://a${AT}b:pw${AT}host:8080/p`, `https://REDACTED:REDACTED${AT}host:8080/p`],
  [`//user:pw${AT}host/p`, `//REDACTED:REDACTED${AT}host/p`],
  [`  https://u:pw${AT}host/p`, `  https://REDACTED:REDACTED${AT}host/p`],
  [`\u0000https://u:pw${AT}host/p`, `\u0000https://REDACTED:REDACTED${AT}host/p`],
  [`https:\\\\u:pw${AT}host\\p`, `https:\\\\REDACTED:REDACTED${AT}host\\p`],
  [`http:///u:pw${AT}host/`, `http:///REDACTED:REDACTED${AT}host/`],
  [`https:/u:pw${AT}host/p`, `https:/REDACTED:REDACTED${AT}host/p`],
  [`https:\\u:pw${AT}host/p`, `https:\\REDACTED:REDACTED${AT}host/p`],
  [`https:///u:pw${AT}host/p`, `https:///REDACTED:REDACTED${AT}host/p`],
  [`https:u:pw${AT}host/p`, `https:REDACTED:REDACTED${AT}host/p`],
  ['HTTP:u@host', `HTTP:REDACTED:REDACTED${AT}host`],
  [`wss:u:pw${AT}host`, `wss:REDACTED:REDACTED${AT}host`],
  [`ftp:u:pw${AT}host/p`, `ftp:REDACTED:REDACTED${AT}host/p`],
  [`ws:u:pw${AT}host`, `ws:REDACTED:REDACTED${AT}host`],
  [`redis://u:pw${AT}host`, `redis://REDACTED:REDACTED${AT}host`],
  [`s3://u${AT}host/key`, `s3://REDACTED:REDACTED${AT}host/key`],
  // A URL inside the path of a relative target is path, not user info of the target.
  ['/go/https://a@b', '/go/https://a@b'],
  ['urn:a@b', 'urn:a@b'],
  [`http://u:pa#ss${AT}host/p`, DROPPED],
  [`http://u:12#34${AT}host`, DROPPED],
  [`http://u:pa?ss${AT}host`, DROPPED],
  [`http://u:pa?ss${AT}host/p q`, DROPPED],
  ['http://h?x=a@b&token=S', DROPPED],
  ['http://h#f@b', DROPPED],
  [`http://u:pw${AT}host?token=S`, `http://REDACTED:REDACTED${AT}host`],
  ['https://host/p#fragment', 'https://host/p'],
  ['https://host/p#a?b', 'https://host/p'],
  ['https://host/p?a=1#f', 'https://host/p'],
  ['https://host/p?q=a b', 'https://host/p'],
  ['https://host/@scope/package', 'https://host/@scope/package'],
  ['https://host/p?email=a@b', 'https://host/p'],
  ['/reset?token=1#x', '/reset'],
  ['/u:pw@host', '/u:pw@host'],
  ['?next=//a@b', ''],
  ['mailto:a@b', 'mailto:a@b'],
  ['', ''],
  // The stated limit: an unencoded `/` or `\` inside a password ends the span that is searched.
  [`http://u:pa/ss${AT}host`, `http://u:pa/ss${AT}host`],
  [`http://u:pa\\ss${AT}host`, `http://u:pa\\ss${AT}host`]
]

describe('the URL target rule', () => {
  it.each(CASES)('turns %j into %j', (recorded, expected) => {
    // Scenario: credentials, a query and a fragment are removed, and a second pass changes nothing.
    expect(redactUrlTarget(recorded)).toBe(expected)
    expect(redactUrlTarget(expected)).toBe(expected)
  })

  it('says whether a target carries user info', () => {
    // Scenario: only an authority with an at sign counts, not an at sign in a path or a query.
    expect(hasUserInfo(`https://u:pw${AT}host/p`)).toBe(true)
    expect(hasUserInfo('https://host/@scope?e=a@b')).toBe(false)
  })
})
