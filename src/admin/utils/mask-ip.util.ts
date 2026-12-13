/**
 * Masks a client address before it leaves the admin surface.
 *
 * Layer: admin, utils. The store keeps the raw value; the read surface must not become a second
 * place a full address is shown.
 */
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/
/** Hex groups, colons and an optional dotted tail: a shape check, since masking only needs to refuse text. */
const IPV6 = /^(?=(?:[^:]*:){2})[0-9a-f:.]+$/i

/** The text up to its zone id, when it has one. */
function withoutZone(text: string): string {
  const zone = text.indexOf('%')
  return zone === -1 ? text : text.slice(0, zone)
}

/** Whether the text has the shape of an IPv4 or IPv6 address, apart from a zone id. */
function looksLikeAddress(text: string): boolean {
  const bare = withoutZone(text)
  return IPV4.test(bare) || IPV6.test(bare)
}

/** An IPv4 address followed by a port. */
const IPV4_PORT = /^(\d{1,3}(?:\.\d{1,3}){3})(:\d{1,5})$/
/** An IPv6 address in brackets, with or without a port. */
const BRACKETED = /^\[([^\]]*)\](:\d{1,5})?$/

/** The address without its zone id, its last group replaced; the caller has checked the shape. */
function maskLastGroup(zoned: string): string {
  const address = withoutZone(zoned)
  const dot = address.lastIndexOf('.')
  if (dot !== -1) return `${address.slice(0, dot + 1)}x`
  return `${address.slice(0, address.lastIndexOf(':') + 1)}x`
}

/** One entry with the last group of its address replaced; `x` when it holds no address. */
function maskOne(candidate: string): string {
  const entry = candidate.trim()
  const bracketed = BRACKETED.exec(entry)
  if (bracketed !== null) {
    // The first group is not optional, so a match always holds it.
    const [, inner, port = ''] = bracketed as RegExpExecArray & [string, string]
    return inner.includes(':') && looksLikeAddress(inner) ? `[${maskLastGroup(inner)}]${port}` : 'x'
  }
  const ported = IPV4_PORT.exec(entry)
  const address = ported?.[1] ?? entry
  const port = ported?.[2] ?? ''
  return looksLikeAddress(address) ? `${maskLastGroup(address)}${port}` : 'x'
}

/**
 * The address with its last group replaced: `203.0.113.x`, `2001:db8::x`; a port and brackets are
 * kept. A forwarded list has each entry masked; a value that is not text, or an entry that is not an
 * address, becomes `x`. An IPv6 address outside brackets is read as one with no port.
 */
export function maskAddress(value: unknown): string {
  if (typeof value !== 'string') return 'x'
  return value.split(',').map(maskOne).join(', ')
}
