/**
 * Makes text safe to send: the usual accidental secrets out, no line break a report could forge an
 * entry with, then cut to a limit.
 *
 * Layer: browser, utils. Every scan here runs in time linear in the text. The server scrubs again and
 * is the guarantee; this is defence in depth, so a secret never leaves the page that held it.
 */

/** What stands for a secret. */
const CENSOR = '[REDACTED]'

/** Controls that separate words or lines: a space, so no two words join. */
const BREAKS = /[\t-\r\u0085\u2028\u2029]/g

/** The other C0 and C1 controls, DEL and the bidirectional controls: removed. */
const CONTROLS = /[\p{Cc}\p{Bidi_Control}]/gu

/**
 * Replaces what follows `Bearer`, a JSON Web Token (an `eyJ` run with two dots after it) and the
 * query and fragment of anything shaped like a URL. A run is looked at once, so the cost does not
 * grow with the number of `eyJ` in it.
 *
 * @param value - The text.
 * @returns The text with those parts replaced.
 */
export function scrub(value: string): string {
  return value
    .replace(/(bearer\s+)\S+/gi, `$1${CENSOR}`)
    .replace(/[\w.+/=-]+/g, (run) => {
      const at = run.indexOf('eyJ')
      return run.slice(at).split('.').length > 2 ? run.slice(0, at) + CENSOR : run
    })
    .replace(/[?#]\S*/g, CENSOR)
}

/**
 * Removes the line breaks and controls from one line.
 *
 * @param value - The text.
 * @returns The text on one line.
 */
export function plain(value: string): string {
  return value.replace(BREAKS, ' ').replace(CONTROLS, '')
}

/**
 * Cuts to a length, never leaving half of a surrogate pair.
 *
 * @param value - The text.
 * @param max - The most UTF-16 units kept.
 * @returns The text, at most `max` long.
 */
export function cut(value: string, max: number): string {
  return value.slice(0, max).replace(/[\ud800-\udbff]$/, '')
}

/**
 * One line of text: scrubbed, then freed of controls, then cut. The order matters: a cut first could
 * split a secret past its pattern, and a control removed first could join two words into one.
 *
 * @param value - The text.
 * @param max - The most characters kept.
 * @returns The text.
 */
export function oneLine(value: string, max: number): string {
  const head = value.slice(0, max * 4)
  return cut(plain(scrub(head.length < value.length ? `${head}..` : head)), max)
}

/**
 * A stack: its lines kept, each cleaned as {@link line} is, at most `lines` of them and `max`
 * characters in all.
 *
 * @param value - The stack.
 * @param lines - The most lines kept.
 * @param max - The most characters kept.
 * @returns The stack.
 */
export function stack(value: string, lines: number, max: number): string {
  const head = value.slice(0, max * 4)
  const kept = scrub(head.length < value.length ? `${head}..` : head)
    .split('\n')
    .slice(0, lines)
  return cut(kept.map(plain).join('\n'), max)
}
