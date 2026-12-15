/**
 * Where the header of a JSON Web Token starts in a run of base64 text.
 *
 * Layer: server/utils. A header is a JSON object that names its algorithm, and the blanks around its
 * `{`, a byte order mark and its first key all change how its base64 starts: it is told by decoding,
 * never by a fixed beginning such as `eyJ`. It imports nothing, so a bundle that takes it takes no more.
 */

/** The opening of a header once decoded: `{`, JSON blanks and the quote of its first key. */
const OPENING = /\{[\t\n\r ]*"/

/** The member every JOSE header holds, whatever its first key is. */
const ALGORITHM = /"alg"[\t\n\r ]*:/i

/** A JSON blank or a byte of the byte order mark, either of which may stand before the `{`. */
const BEFORE_HEADER = /[\t\n\r \xef\xbb\xbf]/

/** Where a header starts in text decoded from one alignment, as an index of the text, or Infinity. */
function startAt(text: string, alignment: number): number {
  const bytes = Buffer.from(text.slice(alignment), 'base64url').toString('latin1')
  // Every later opening reads less of the text, so the first answers for all of them.
  let at = OPENING.exec(bytes)?.index ?? bytes.length
  if (!ALGORITHM.test(bytes.slice(at))) return Infinity
  while (BEFORE_HEADER.test(bytes.slice(at - 1, at))) at--
  return alignment + Math.floor((at * 4) / 3)
}

/**
 * Where the header of a JSON Web Token starts in one dot-separated part, or -1. Either base64
 * alphabet, padded or not. The part is decoded once per alignment, so the cost is linear in it.
 *
 * @param part - Text of the base64 characters of either alphabet and `=`, without dots.
 * @returns The index of the first character of the header.
 */
export function tokenHeaderStart(part: string): number {
  // The decoder stops at a `=`, so what follows one is read on its own. Seven bytes, `{"alg":`,
  // are the least that name an algorithm, and take ten characters. The pieces are cut with
  // `indexOf` and not with a pattern, as a regex overflows its stack on a long enough piece.
  // Stryker disable next-line EqualityOperator: from === part.length makes an empty piece, under ten, and the loop ends
  for (let from = 0; from < part.length;) {
    const equals = part.indexOf('=', from)
    const end = equals === -1 ? part.length : equals
    if (end - from >= 10) {
      const piece = part.slice(from, end)
      let first = Infinity
      // A base64 group is four characters, so a header starts at one of four alignments.
      for (let alignment = 0; alignment !== 4; alignment++) {
        first = Math.min(first, startAt(piece, alignment))
      }
      if (first !== Infinity) return from + first
    }
    from = end + 1
  }
  return -1
}
