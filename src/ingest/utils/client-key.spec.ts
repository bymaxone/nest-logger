/**
 * Which addresses share a client key.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { createHmac } from 'node:crypto'

import { clientKey } from './client-key'

const secret = Buffer.alloc(32, 7)
const key = (ip: unknown): string => clientKey(ip, secret)

describe('clientKey', () => {
  it('is 32 hexadecimal characters and depends on the secret', () => {
    expect(key('203.0.113.7')).toMatch(/^[0-9a-f]{32}$/)
    expect(clientKey('203.0.113.7', Buffer.alloc(32, 8))).not.toBe(key('203.0.113.7'))
  })

  it('tells IPv4 addresses apart', () => {
    expect(key('203.0.113.7')).not.toBe(key('203.0.113.8'))
  })

  it.each([
    ['2001:db8:1:2::1', '2001:db8:1:2:ffff:ffff:ffff:ffff'],
    ['2001:0DB8:0001:0002::1', '2001:db8:1:2::2'],
    ['2001:db8::1', '2001:db8:0:0:5::'],
    ['fe80::1%en0', 'fe80::2%eth1'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['::FFFF:203.0.113.7', '203.0.113.7'],
    ['64:ff9b::192.0.2.1', '64:ff9b::192.0.2.2']
  ])('gives %s and %s one key', (first, second) => {
    expect(key(first)).toBe(key(second))
  })

  it.each([
    ['2001:db8:1:2::1', '2001:db8:1:3::1'],
    ['1:2:3:4:5:6:7:8', '1:2:3:5:5:6:7:8'],
    ['::1:2:3:4:5', '::2:3:4:5']
  ])('tells %s from %s', (first, second) => {
    expect(key(first)).not.toBe(key(second))
  })

  it('counts a dotted tail as two groups', () => {
    expect(key('1:2:3::5:192.0.2.1')).toBe(key('1:2:3:0:0:5::'))
    expect(key('1:2::192.0.2.1')).toBe(key('1:2::'))
  })

  it.each(['', 'not-an-address', undefined, 7])('gives %j the key of the unreadable', (ip) => {
    expect(key(ip)).toBe(key('unknown'))
  })

  it.each([
    ['::1', '0:0:0:0:0:0:0:1'],
    ['1::4:5:6:7:8', '1:0:0:4::'],
    ['1::5:6:7:192.0.2.1', '1:0:0:5::'],
    ['fe80::1%en0', 'fe80::1']
  ])('places the groups of %s as those of %s', (first, second) => {
    expect(key(first)).toBe(key(second))
  })

  it('keeps the groups of the /64 apart from one another', () => {
    expect(key('1:23::')).not.toBe(key('12:3::'))
  })

  it('hashes one word for every unreadable address', () => {
    const expected = createHmac('sha256', secret).update('unknown').digest('hex').slice(0, 32)

    expect(key('not-an-address')).toBe(expected)
  })
})
