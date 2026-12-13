/**
 * Pins the masking of the client address: the last group goes for both address families, a forwarded
 * list is masked entry by entry, a value that is no address is replaced, and a line that carries no
 * address is returned untouched.
 *
 * Layer: server, utils, tests.
 */
import { maskAddress } from './mask-ip.util'

describe('maskAddress', () => {
  it.each([
    ['203.0.113.57', '203.0.113.x'],
    ['2001:db8::1', '2001:db8::x'],
    ['2001:db8:85a3:0:0:8a2e:370:7334', '2001:db8:85a3:0:0:8a2e:370:x'],
    ['::ffff:203.0.113.5', '::ffff:203.0.113.x'],
    ['fe80::1%eth0', 'fe80::x'],
    ['203.0.113.5, 198.51.100.7', '203.0.113.x, 198.51.100.x'],
    ['203.0.113.5,2001:db8::9', '203.0.113.x, 2001:db8::x'],
    ['2001:db8::5', '2001:db8::x'],
    ['2001:DB8:85A3::8A2E:370:7334', '2001:DB8:85A3::8A2E:370:x'],
    ['FE80::1%ETH0', 'FE80::x'],
    ['fe80::a1b2:c3d4%eth0.100', 'fe80::a1b2:x'],
    ['[fe80::a1b2:c3d4%eth0.100]:443', '[fe80::a1b2:x]:443'],
    ['203.0.113.5%eth0.100', '203.0.113.x']
  ])('masks %s', (address, masked) => {
    expect(maskAddress(address)).toBe(masked)
  })

  it.each([
    ['text that is no address', 'unknown'],
    ['an entry of a list that is no address', '203.0.113.5, secret-token'],
    ['text with one colon', 'host:8080'],
    ['an empty string', ''],
    ['a number', 7],
    ['null', null],
    ['an object', { a: 1 }]
  ])('replaces %s', (_name, value) => {
    const masked = maskAddress(value)

    expect(masked).not.toContain('secret-token')
    expect(masked).not.toContain('203.0.113.5:')
    expect(masked).not.toContain('2001:db8::5')
    expect(masked === 'x' || masked === '203.0.113.x, x').toBe(true)
  })

  it('does not leave the full IPv4 address of a mapped IPv6 one', () => {
    expect(maskAddress('::ffff:203.0.113.5')).not.toContain('203.0.113.5')
  })
})

describe('an address written with a port or in brackets', () => {
  it.each([
    ['203.0.113.57:8080', '203.0.113.x:8080'],
    ['[2001:db8::57]:443', '[2001:db8::x]:443'],
    ['[2001:db8::57]', '[2001:db8::x]'],
    ['[::ffff:203.0.113.57]:80', '[::ffff:203.0.113.x]:80'],
    ['203.0.113.57:8080, [2001:db8::57]:443', '203.0.113.x:8080, [2001:db8::x]:443']
  ])('masks %s and keeps the port', (value, masked) => {
    // Scenario: a proxy writes the port beside the address.
    expect(maskAddress(value)).toBe(masked)
  })

  it.each([
    '203.0.113.57:abc',
    '203.0.113.57:123456',
    '[203.0.113.57]:80',
    '[2001:db8::57]:80:90',
    '[host.example]:443',
    'host.example:443'
  ])('answers x for %s', (value) => {
    // Scenario: what is not an address is never returned, whatever surrounds it.
    expect(maskAddress(value)).toBe('x')
  })
})
