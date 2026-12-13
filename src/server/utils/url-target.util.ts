/**
 * The rule that redacts a whole request target, shared by what the logger writes and what the admin
 * surface returns, so the two cannot drift. It is the rule the other `@bymax-one/nest-*` packages
 * apply to a URL.
 *
 * Layer: server, utils. It imports nothing.
 */

/**
 * What stands where a URL held user info: the marker the URL semantic conventions name, and the one
 * the HTTP and undici instrumentations write.
 */
const CREDENTIALS_MARKER = 'REDACTED:REDACTED@'

/**
 * A target with user info. Its parts are the start of the authority, everything up to the last `@`
 * before the next slash or backslash, and the rest. The authority starts where a URL parser starts
 * it: after `http`, `https`, `ws`, `wss` or `ftp` and any number of slashes or backslashes, none
 * included; after any other scheme and at least one; or after two or more with no scheme.
 */
const WITH_USER_INFO =
  /^([^!-~]*(?:(?:https?|wss?|ftp):[/\\]*|[a-z][a-z\d+.-]*:[/\\]+|[/\\]{2,}))([^/\\]*)@([\s\S]*)/i

/** The first character of a query or of a fragment. */
const QUERY_OR_FRAGMENT = /[?#]/

/** A query or a fragment, to the end of the text. */
const FROM_QUERY_OR_FRAGMENT = /[?#][\s\S]*/

/**
 * Writes a target with its user info masked. When what is masked held a `?` or a `#`, what follows
 * the `@` may be the tail of a query, so nothing of it is kept.
 */
function maskUserInfo(_match: string, start: string, userInfo: string, rest: string): string {
  return start + CREDENTIALS_MARKER + (QUERY_OR_FRAGMENT.test(userInfo) ? '' : rest)
}

/**
 * Whether the target carries user info.
 *
 * @param target - A whole URL or a request target.
 * @returns `true` when {@link redactUrlTarget} would mask it.
 */
export function hasUserInfo(target: string): boolean {
  return WITH_USER_INFO.test(target)
}

/**
 * Removes the user info, the query and the fragment from a request target.
 *
 * The user info is searched for up to the first slash or backslash, past any `?` and `#`, because a
 * password may hold one unencoded. A password that holds an unencoded slash or backslash is not
 * recognised.
 *
 * @param target - A whole URL or a request target.
 * @returns The target without them.
 * @example
 *   redactUrlTarget('https://user@host/reset?token=secret#x')
 *   // → 'https://REDACTED:REDACTED' + '@host/reset'
 */
export function redactUrlTarget(target: string): string {
  return target.replace(WITH_USER_INFO, maskUserInfo).replace(FROM_QUERY_OR_FRAGMENT, '')
}
