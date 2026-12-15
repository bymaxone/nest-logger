/**
 * The checks on the headers of an ingest request, which run before anything of its body is read.
 *
 * Layer: ingest, utils. They keep another site's page from using the route through a browser. A
 * scripted client sends what it likes, so they are not a security boundary.
 */

/** `sendBeacon` sends a string as `text/plain`. */
const MEDIA_TYPES: readonly string[] = ['application/json', 'text/plain']

const HOST = /^[A-Za-z0-9.\-_[\]:]+$/

/**
 * Whether a body of this content type is read.
 *
 * @param contentType - The `Content-Type` header.
 * @returns `true` for JSON and plain text, with or without parameters.
 */
export function isReadableMediaType(contentType: string | undefined): boolean {
  // An absent header reads as the text "undefined", which is no readable type.
  const type = String(contentType?.split(';', 1))
  return MEDIA_TYPES.includes(type.trim().toLowerCase())
}

/** Whether `origin` names the host and port of `host`. The scheme is not compared. */
function isOwnOrigin(origin: string, host: string): boolean {
  if (!HOST.test(host)) return false
  try {
    const url = new URL(origin)
    return url.origin === origin && url.host === new URL(`${url.protocol}//${host}`).host
  } catch {
    return false
  }
}

/** What a request says about where it comes from. */
export interface RequestOrigin {
  origin: string | undefined
  secFetchSite: string | undefined
  host: string
}

/**
 * Whether a request may post. A listed origin is accepted whatever `Sec-Fetch-Site` says, since a
 * frontend on another site sends `cross-site`. A request with neither header is accepted: older
 * browsers and beacons send neither.
 *
 * @param request - The `Origin`, `Sec-Fetch-Site` and `Host` of the request.
 * @param allowed - The configured origins, or `undefined` for the request's own host.
 * @returns `false` to refuse.
 */
export function isAllowedOrigin(
  request: RequestOrigin,
  allowed: readonly string[] | undefined
): boolean {
  const { origin, secFetchSite, host } = request
  if (origin !== undefined && allowed?.includes(origin) === true) return true
  if (secFetchSite !== undefined && !['same-origin', 'same-site'].includes(secFetchSite)) {
    return false
  }
  if (origin === undefined) return true
  return allowed === undefined && isOwnOrigin(origin, host)
}
