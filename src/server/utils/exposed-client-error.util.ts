/**
 * Reads the `http-errors` shape of a client error that is not an `HttpException`.
 *
 * Layer: server, utils. The body parser raises such an error for a body over the limit (413) or an
 * unsupported content encoding (415): an `Error` with a `status` or `statusCode` and `expose: true`,
 * which the package sets to say the message is safe to send to the client. The Express adapter of
 * NestJS rebuilds it as an `HttpException` before any filter runs, and it is read back from there.
 */
import { STATUS_CODES } from 'node:http'

import { HttpException } from '@nestjs/common'

import { isError } from './is-error.util'

/** The status and the message of an exposed client error. */
export interface ExposedClientError {
  /** The 4xx status the error carries. */
  readonly status: number
  /** The message the error exposes to the client. */
  readonly message: string
  /** The message the library writes to its own log entry for it: a fixed one for a known type. */
  readonly logMessage: string
  /** The parser `type`, present only when `logMessage` is a fixed text standing in for `message`. */
  readonly bodyParserType?: string
}

/** The lowest and highest status of a client error. */
const MIN_CLIENT_STATUS = 400
const MAX_CLIENT_STATUS = 499

/**
 * The `type` of an exposed error whose own message repeats what the client sent, and the fixed
 * message sent in its place. The body parser words these as `unsupported content encoding "<value>"`
 * and `unsupported charset "<value>"`, with the client's header value inside.
 */
const FIXED_MESSAGES: ReadonlyMap<string, string> = new Map([
  ['encoding.unsupported', 'unsupported content encoding'],
  ['charset.unsupported', 'unsupported charset']
])

/**
 * The `type` of an exposed error whose message may quote the request body, and the fixed text the
 * library's own log entry carries in place of it. The client still receives the message itself:
 * the response body is the application's concern. A JSON syntax error words its message with a
 * snippet of the body, and a `verify` function's message is the application's own text.
 */
const FIXED_LOG_MESSAGES: ReadonlyMap<string, string> = new Map([
  ...FIXED_MESSAGES,
  ['entity.parse.failed', 'request body could not be parsed'],
  ['entity.verify.failed', 'request body verification failed']
])

/**
 * Read an exposed client error, or nothing.
 *
 * The error is the thrower's own object, so every read is guarded: a getter that throws, a Proxy
 * that does, or a value that cannot be read at all (`null`, `undefined`) makes it not an exposed
 * client error, and the caller treats it as any other failure.
 *
 * @param value - The thrown value.
 * @returns The status and message when `expose` is `true`, the status (`status`, else `statusCode`)
 *   is an integer from 400 to 499 and the message is a string; `undefined` otherwise. The message is
 *   the fixed one for an error whose own would repeat what the client sent; `logMessage` is the fixed
 *   one for a type that may quote the body, with the `type` beside it. Never throws.
 */
export function readExposedClientError(value: unknown): ExposedClientError | undefined {
  try {
    const candidate = value as {
      status?: unknown
      statusCode?: unknown
      expose?: unknown
      type?: unknown
    }
    const status = candidate.status ?? candidate.statusCode
    const message = (value as { message?: unknown }).message
    const isClientStatus =
      typeof status === 'number' &&
      Number.isInteger(status) &&
      status >= MIN_CLIENT_STATUS &&
      status <= MAX_CLIENT_STATUS
    if (candidate.expose !== true || !isClientStatus || typeof message !== 'string')
      return undefined
    const type = candidate.type as string
    const sent = FIXED_MESSAGES.get(type) ?? message
    const logged = FIXED_LOG_MESSAGES.get(type)
    return logged === undefined
      ? { status, message: sent, logMessage: sent }
      : { status, message: sent, logMessage: logged, bodyParserType: type }
  } catch {
    return undefined
  }
}

/**
 * Read the exposed client error an `HttpException` was rebuilt from, or nothing.
 *
 * The Express adapter of NestJS turns an `http-errors` 4xx into
 * `new HttpException(message, status, { cause })`, so the parser's message, with what the client
 * sent in it, would pass for the application's own. Only that shape is read back: a plain
 * `HttpException`, never a subclass, whose status and response are those of its cause.
 *
 * @param exception - The `HttpException` a filter caught.
 * @returns What {@link readExposedClientError} reads from the cause, or `undefined` for any other
 *   `HttpException`. Never throws.
 */
export function readRebuiltClientError(exception: HttpException): ExposedClientError | undefined {
  try {
    if (Object.getPrototypeOf(exception) !== HttpException.prototype) return undefined
    const cause = exception.cause
    const exposed = readExposedClientError(cause)
    if (exposed?.status !== exception.getStatus()) return undefined
    return exception.getResponse() === (cause as Error).message ? exposed : undefined
  } catch {
    return undefined
  }
}

/**
 * Read the error behind an `HttpException` rebuilt from a client error its raiser hid, or nothing.
 *
 * For an `http-errors` error below 500 with `expose: false`, the adapter builds an `HttpException`
 * of that status whose response is the status text. The raiser asked for the error not to reach the
 * client, so the filter treats it as it treats any other failure.
 *
 * @param exception - The `HttpException` a filter caught.
 * @returns The cause, for a plain `HttpException` of that shape; `undefined` for any other. An
 *   application's own `HttpException` of the same status, text and cause reads the same. Never throws.
 */
export function readRebuiltHiddenError(exception: HttpException): Error | undefined {
  try {
    if (Object.getPrototypeOf(exception) !== HttpException.prototype) return undefined
    const status = exception.getStatus()
    const cause = exception.cause as Error & Record<'status' | 'statusCode' | 'expose', unknown>
    const isHidden =
      cause instanceof Error &&
      cause.expose === false &&
      cause.status === status &&
      cause.statusCode === status &&
      status <= MAX_CLIENT_STATUS &&
      exception.getResponse() === (STATUS_CODES[status] ?? 'Internal server error')
    return isHidden ? cause : undefined
  } catch {
    return undefined
  }
}

/**
 * Read the body parser error an `HttpException` was rebuilt from, or nothing.
 *
 * NestJS turns a parser's `SyntaxError` into a `BadRequestException` whose message quotes the body.
 * The cause carries the parser's `type` wherever the parser was mounted, so what to log is read from
 * there.
 *
 * @param exception - The `HttpException` a filter caught.
 * @returns What {@link readExposedClientError} reads from a body parser cause whose message the
 *   exception repeats, or `undefined`. Never throws.
 */
export function readRebuiltParserError(exception: HttpException): ExposedClientError | undefined {
  try {
    const cause = exception.cause
    const exposed = readExposedClientError(cause)
    if (exposed?.bodyParserType === undefined) return undefined
    return exception.message === (cause as Error).message ? exposed : undefined
  } catch {
    return undefined
  }
}

/**
 * Replace an error a body parser raised, whose message and `body` carry what the client sent, with
 * one holding only the fixed log text of its type.
 *
 * @param error - What was thrown, already an `Error`, direct or rebuilt as an `HttpException`.
 * @returns The stand-in, or `error` itself when it has no fixed text. Never throws.
 */
export function withoutParserText(error: Error): Error {
  const logged = parserLogMessage(error)
  if (logged === undefined) return error
  const standIn = new Error(logged)
  standIn.stack = `Error: ${logged}`
  return standIn
}

/**
 * {@link withoutParserText} on a `cause` or an `errors` list.
 *
 * @param value - One error, or a list of them.
 * @returns The same value when it holds no parser error. Never throws.
 */
export function linkWithoutParserText(value: unknown): unknown {
  try {
    if (!Array.isArray(value)) return writtenLink(value)
    // By index: a list may carry its own iterator.
    const members: unknown[] = []
    let replaced = false
    for (let index = 0; index < value.length; index++) {
      const member: unknown = Reflect.get(value, index)
      const written = writtenLink(member)
      replaced ||= written !== member
      members.push(written)
    }
    return replaced ? members : value
  } catch {
    return value
  }
}

/**
 * {@link withoutParserText} on the `cause` of an `options` field, where `HttpException` keeps the
 * cause it is given a second time.
 *
 * @param value - The own field `options` of an error.
 * @returns The same value when its `cause` is no parser error. Never throws.
 */
export function optionsWithoutParserText(value: unknown): unknown {
  try {
    const { cause } = value as { cause?: unknown }
    const written = writtenLink(cause)
    return written === cause ? value : { ...(value as object), cause: written }
  } catch {
    return value
  }
}

function writtenLink(member: unknown): unknown {
  return isError(member) ? withoutParserText(member) : member
}

function parserLogMessage(error: Error): string | undefined {
  try {
    if (error instanceof HttpException) {
      const rebuilt = readRebuiltClientError(error) ?? readRebuiltParserError(error)
      return rebuilt?.bodyParserType === undefined ? undefined : rebuilt.logMessage
    }
    // The type is read first, so the message of an ordinary error is left unread here.
    const type = (error as { type?: unknown }).type as string
    if (!FIXED_LOG_MESSAGES.has(type)) return undefined
    return readExposedClientError(error)?.logMessage
  } catch {
    return undefined
  }
}
