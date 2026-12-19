/**
 * Makes text safe to send: the usual accidental secrets out, no line break a report could forge an
 * entry with, then cut to a limit.
 *
 * Layer: browser, utils. Every scan here runs in time linear in the text. The server scrubs again and
 * is the guarantee; this is defence in depth, so a secret never leaves the page that held it. The
 * page cuts from any `?` or `#` to the end of the word; the server cuts only when something
 * follows the first `?` or `#` and a `/` comes before it or a `=` follows it.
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
 * Cuts to a length and, when it cut, censors the dotted run the cut left at the end. A token whose
 * header the scrub does not know, such as one with a space in it, is still a header and a payload
 * with no second dot once cut, and the server cannot tell it from a file name; a run of this
 * shape at the end of a cut text is lost, which costs a word and not a secret.
 *
 * @param value - The text, after the scrub.
 * @param max - The most characters kept.
 * @param open - Whether the text already ends where the original went on.
 * @returns The text, at most `max` long: the censor can be longer than the run it replaces.
 */
function close(value: string, max: number, open: boolean): string {
  const kept = cut(value, max)
  return open || value.length > max
    ? cut(
        kept.replace(/[\w.+/=-]+/g, (run, at: number) =>
          at + run.length === kept.length && run.includes('.') ? CENSOR : run
        ),
        max
      )
    : kept
}

/**
 * One line of text: freed of controls, then scrubbed, then cut. The order is the server's: a secret
 * a control split is seen once the control is gone, and a cut first could split one past its pattern.
 *
 * @param value - The text.
 * @param max - The most characters kept.
 * @returns The text.
 */
export function oneLine(value: string, max: number): string {
  const head = value.slice(0, max * 4)
  const open = head.length < value.length
  return close(scrub(plain(open ? `${head}..` : head)), max, open)
}

/**
 * A stack: its lines kept, each cleaned as {@link oneLine} is, at most `lines` of them and `max`
 * characters in all.
 *
 * @param value - The stack.
 * @param lines - The most lines kept.
 * @param max - The most characters kept.
 * @returns The stack.
 */
export function stack(value: string, lines: number, max: number): string {
  const head = value.slice(0, max * 4)
  const open = head.length < value.length
  const kept = (open ? `${head}..` : head)
    .split('\n')
    .slice(0, lines)
    .map((line) => scrub(plain(line)))
    .join('\n')
  return close(kept, max, open)
}
