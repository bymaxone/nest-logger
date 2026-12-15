/**
 * Makes browser text safe to log: no line break a report could forge an entry with, and none of the
 * usual accidental secrets.
 *
 * Layer: ingest, utils. Every pattern here runs in time linear in the text.
 */

/** Controls that separate words or lines: replaced by a space, so no two words join. */
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]/g

/** The other C0 and C1 controls, DEL and the bidirectional controls: removed. */
const CONTROLS = /[\p{Cc}\p{Bidi_Control}]/gu

/** A stretch of text between blanks, quotes and angle brackets: a URL holds none of them. */
const RUN = /[^\s"'`<>]+/g

/** A run of the characters of a JSON Web Token, in either base64 alphabet, padded or not. */
const TOKEN_RUN = /[A-Za-z0-9_.+/=-]+/g

/**
 * Where a header may start: the first two characters of the base64 of `{`, of a blank before it or
 * of a byte order mark. A lookahead, so no candidate hides the next one.
 */
const HEADER_CANDIDATE = /(?=e[yw]|I[ACH]|C[QSXgin]|D[QSX]|77u)/g

/** A header once decoded: `{` and the quote and first letter of a key, with blanks around the `{`. */
const HEADER = /^(?:\xef\xbb\xbf)?\s*\{\s*"[a-z]/i

const BEARER = /(bearer\s+)[^\s"'`<>]+/gi

/** A trailing line and column, and the parenthesis of a stack frame. */
const FRAME_END = /(:\d{1,9}){0,2}\)?$/

/** The URL with its query and fragment replaced, or the run as it is when it is no URL. */
function withoutQuery(run: string, censor: string): string {
  const start = run.search(/[?#]/)
  if (start === -1) return run
  const before = run.slice(0, start)
  const rest = run.slice(start + 1)
  // A question mark in prose is followed by nothing, or names no path and no parameter.
  if (rest === '' || !(before.includes('/') || rest.includes('='))) return run
  return `${before}${censor}${rest.slice(rest.search(FRAME_END))}`
}

/**
 * Where the header of a JSON Web Token starts in a segment, or -1. Each candidate is decoded to
 * tell, 24 characters and no more, so the search stays linear in the text.
 */
function headerStart(segment: string): number {
  for (const { index } of segment.matchAll(HEADER_CANDIDATE)) {
    const bytes = Buffer.from(segment.slice(index, index + 24), 'base64url').toString('latin1')
    if (HEADER.test(bytes)) return index
  }
  return -1
}

/** The run with a token replaced from its header on: a header and two segments after it. */
function withoutToken(run: string, censor: string): string {
  let offset = 0
  for (const segment of run.split('.').slice(0, -2)) {
    const start = headerStart(segment)
    if (start !== -1) return `${run.slice(0, offset + start)}${censor}`
    offset += segment.length + 1
  }
  return run
}

/**
 * Replaces the query and fragment of any URL, anything shaped like a JSON Web Token and anything
 * following `Bearer`.
 *
 * @param value - The text.
 * @param censor - What stands for a secret.
 * @returns The scrubbed text.
 */
export function scrubSecrets(value: string, censor: string): string {
  return value
    .replace(BEARER, (_match, scheme: string) => `${scheme}${censor}`)
    .replace(TOKEN_RUN, (run) => withoutToken(run, censor))
    .replace(RUN, (run) => withoutQuery(run, censor))
}

/**
 * A single-line field: line breaks and controls out, then scrubbed.
 *
 * @param value - The text.
 * @param censor - What stands for a secret.
 * @returns The text on one line.
 */
export function cleanLine(value: string, censor: string): string {
  return scrubSecrets(value.replace(BREAKS, ' ').replace(CONTROLS, ''), censor)
}

/**
 * A stack: its lines kept, everything else as in {@link cleanLine}, then cut. Scrubbing comes first,
 * so a cut cannot split a secret past its pattern.
 *
 * @param value - The stack as sent.
 * @param censor - What stands for a secret.
 * @param limits - The most lines and characters kept.
 * @returns The stack and whether it was cut.
 */
export function cleanStack(
  value: string,
  censor: string,
  limits: { readonly stackLines: number; readonly stackLength: number }
): { stack: string; truncated: boolean } {
  const lines = value.split('\n').map((line) => cleanLine(line.replace(/\r$/, ''), censor))
  const stack = lines.slice(0, limits.stackLines).join('\n')
  return {
    stack: stack.slice(0, limits.stackLength),
    truncated: lines.length > limits.stackLines || stack.length > limits.stackLength
  }
}
