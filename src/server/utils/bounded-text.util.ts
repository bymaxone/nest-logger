/**
 * The length of the text the logger writes.
 *
 * Layer: server/utils. A stack and a message are text the logger copies from a value it does not
 * own, and the engine can build one hundreds of megabytes long (the stack header of an error whose
 * `name` and `message` are themselves errors stringifies them), so each is written at most
 * {@link MAX_TEXT_LENGTH} characters long and ends with {@link TEXT_TRUNCATED} when it was cut.
 */

import { replacer, stringify } from './captured-builtins.util'

/** Longest stack or message written to an entry, in characters. */
export const MAX_TEXT_LENGTH = 16_384

/** Appended to a text that was cut at {@link MAX_TEXT_LENGTH}. */
export const TEXT_TRUNCATED = '…[truncated]'

/** What JSON writes as it is and a viewer can act on: DEL, the C1 range and the two separators. */
export const replaceRawInJson = replacer(/[\u007F-\u009F\u2028\u2029]/g)

/** The UTF-8 bytes serialized JSON takes in the line, where each of those is a six-byte escape. */
export function writtenBytes(text: string): number {
  return Buffer.byteLength(replaceRawInJson(text, '??????'), 'utf-8')
}

/**
 * {@link cutText} for a value that is a string, and the value itself for anything else. A thrown
 * value can carry any type where the type system says `string`, and a logging path must not throw
 * because of what an error holds.
 *
 * @internal Shared across the logger. NOT re-exported by the package barrel.
 * @param value - A field that is usually text.
 * @returns The cut text, or `value` unchanged when it is not a string.
 */
export function cutIfText(value: unknown): unknown {
  return typeof value === 'string' ? cutText(value) : value
}

/**
 * Cut `text` at `limit` characters when it is longer, or when `alreadyCut` says it is the
 * start of something longer, and append {@link TEXT_TRUNCATED}. A cut that falls between the two
 * halves of a surrogate pair drops the first half, so the result is well-formed text.
 *
 * @internal Shared across the logger. NOT re-exported by the package barrel.
 * @param text - The text to bound.
 * @param alreadyCut - `true` when `text` is the part of a longer text that was read.
 * @param limit - The most characters kept; {@link MAX_TEXT_LENGTH} when not given.
 * @returns The text, or its first `limit` characters followed by {@link TEXT_TRUNCATED}.
 */
export function cutText(text: string, alreadyCut = false, limit = MAX_TEXT_LENGTH): string {
  if (!alreadyCut && text.length <= limit) return text
  return wholePrefix(text, limit) + TEXT_TRUNCATED
}

/** The first `length` code units of `text`, without the first half of a surrogate pair at the end. */
function wholePrefix(text: string, length: number): string {
  const head = text.slice(0, length)
  const last = head.charCodeAt(head.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head
}

/** {@link writtenBytes} of `text` as a string value there, without its quotes. */
function valueBytes(text: string): number {
  return writtenBytes(stringify(text)) - 2
}

/**
 * A text cut so that it takes at most `maxBytes` UTF-8 bytes in the line, marker included, at a
 * character boundary. The size counts the escapes of JSON and of the line.
 *
 * @internal Shared across the logger. NOT re-exported by the package barrel.
 * @param text - The text.
 * @param maxBytes - The most bytes the result may take.
 * @returns `text` when it fits, else its longest whole-character prefix that leaves room for
 *   {@link TEXT_TRUNCATED}, followed by it; when the ceiling cannot hold the marker, the longest
 *   whole-character prefix that fits, with no marker.
 */
export function cutBytes(text: string, maxBytes: number): string {
  if (valueBytes(text) <= maxBytes) return text
  const markerBytes = Buffer.byteLength(TEXT_TRUNCATED, 'utf-8')
  const marked = maxBytes >= markerBytes
  const room = marked ? maxBytes - markerBytes : maxBytes
  // The longest prefix that fits, by halving: no code unit takes less than one byte.
  let low = 0
  let high = room
  while (low < high) {
    const span = high - low
    const middle = low + (span + (span % 2)) / 2
    if (valueBytes(wholePrefix(text, middle)) <= room) low = middle
    else high = middle - 1
  }
  // Through UTF-8 and back, so a surrogate with no partner is written as the replacement character.
  const kept = Buffer.from(wholePrefix(text, low), 'utf-8').toString('utf-8')
  return kept + (marked ? TEXT_TRUNCATED : '')
}
