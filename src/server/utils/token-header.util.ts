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

/** Where a header starts in text decoded from one alignment, as an index of the text, or -1. */
function startAt(text: string, alignment: number): number {
  const bytes = Buffer.from(text.slice(alignment), 'base64url').toString('latin1')
  let at = OPENING.exec(bytes)?.index ?? -1
  // Every later opening reads less of the text, so the first answers for all of them.
  if (at === -1 || !ALGORITHM.test(bytes.slice(at))) return -1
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
  let offset = 0
  // The decoder stops at a `=`, so what follows one is read on its own.
  for (const piece of part.split('=')) {
    let first = -1
    // A base64 group is four characters, so a header starts at one of four alignments.
    for (let alignment = 0; alignment !== 4; alignment++) {
      const at = startAt(piece, alignment)
      if (at >= 0 && (first < 0 || at < first)) first = at
    }
    if (first >= 0) return offset + first
    offset += piece.length + 1
  }
  return -1
}
