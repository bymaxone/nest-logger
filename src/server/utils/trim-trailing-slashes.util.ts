/**
 * Removes the slashes a base URL ends with, so a path appended to it starts with one.
 *
 * Layer: server, utils — shared with the `loki` and `admin` subpaths. A loop and not `/\/+$/`,
 * whose backtracking grows with the square of a run of slashes that does not end the text.
 */

/**
 * @param text - A URL or a path.
 * @returns The text without its trailing slashes.
 */
export function trimTrailingSlashes(text: string): string {
  let end = text.length
  while (text.endsWith('/', end)) end -= 1
  return text.slice(0, end)
}
