/**
 * Where the header of a JSON Web Token starts in a run of base64 text.
 *
 * Layer: server/utils. A header is a JSON object, so the blanks around its `{`, a byte order mark and
 * the name of its first key all change how its base64 starts: it is told by decoding, never by a
 * fixed beginning such as `eyJ`.
 */

/** A base64 group is four characters, so a header starts at one of four alignments. */
const ALIGNMENTS = [0, 1, 2, 3]

/** A header once decoded: `{`, JSON blanks, the quote of a key and the first character of its name. */
const HEADER = /\{[\t\n\r ]*"[\w$@]/

/** A JSON blank or a byte of the byte order mark, either of which may stand before the `{`. */
const BEFORE_HEADER = /[\t\n\r \xef\xbb\xbf]/

/** Where a header starts in text decoded from one alignment, as an index of the text, or -1. */
function startAt(text: string, alignment: number): number {
  const bytes = Buffer.from(text.slice(alignment), 'base64url').toString('latin1')
  let at = bytes.search(HEADER)
  if (at === -1) return -1
  while (BEFORE_HEADER.test(bytes.charAt(at - 1))) at--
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
    const starts = ALIGNMENTS.map((alignment) => startAt(piece, alignment)).filter((at) => at >= 0)
    if (starts.length > 0) return offset + Math.min(...starts)
    offset += piece.length + 1
  }
  return -1
}
