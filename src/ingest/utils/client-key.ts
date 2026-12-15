/**
 * The key a client is limited by: a keyed hash of its address, never the address.
 *
 * Layer: ingest, utils. An IPv6 client holds at least a /64, so the /64 is what is hashed.
 */
import { createHmac } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'

/** What every unreadable address is hashed as. */
const UNREADABLE = 'unknown'

/** The eight groups of an IPv6 address written with `::` or with a dotted tail. */
function groups(address: string): string[] {
  const side = (part: string): string[] =>
    part === ''
      ? []
      : part.split(':').flatMap((group) => (group.includes('.') ? [group, group] : [group]))
  const gap = address.indexOf('::')
  if (gap === -1) return side(address)
  const first = side(address.slice(0, gap))
  const last = side(address.slice(gap + 2))
  return [...first, ...Array<string>(8 - first.length - last.length).fill('0'), ...last]
}

/** What of an address identifies one client. */
function clientPart(ip: string): string {
  const address = ip.split('%', 1).toString()
  if (isIPv4(address)) return address
  if (!isIPv6(address)) return UNREADABLE
  const mapped = address.slice(address.lastIndexOf(':') + 1)
  if (address.toLowerCase().startsWith('::ffff:') && isIPv4(mapped)) return mapped
  return groups(address)
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(':')
}

/**
 * The key of the client at `ip`.
 *
 * @param ip - The address as the framework reports it. An unreadable one shares one key.
 * @param secret - The key of the hash.
 * @returns 32 hexadecimal characters.
 */
export function clientKey(ip: unknown, secret: Uint8Array): string {
  return createHmac('sha256', secret)
    .update(typeof ip === 'string' ? clientPart(ip) : UNREADABLE)
    .digest('hex')
    .slice(0, 32)
}
