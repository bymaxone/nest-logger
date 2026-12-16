/**
 * The errors the log query surface raises.
 *
 * Layer: admin. Each is an `HttpException` whose body is `{ code, message, details? }`, so a Nest
 * host answers it as it is. The message is library text and never carries a value the caller sent or
 * the store answered; the original failure stays on `cause`.
 */
import { HttpException } from '@nestjs/common'

/** The closed set of error codes. */
export const LOG_QUERY_ERROR_CODES = [
  'logger.store_unavailable',
  'logger.invalid_query',
  'logger.limit_exceeded',
  'logger.not_configured'
] as const

/** One of {@link LOG_QUERY_ERROR_CODES}. */
export type LogQueryErrorCode = (typeof LOG_QUERY_ERROR_CODES)[number]

/** Which parameter of the call was refused. */
export interface LogQueryErrorDetails {
  /** The name of the parameter, never its value. */
  parameter: string
}

/** Base of the four errors. */
export class LogQueryException extends HttpException {
  readonly code: LogQueryErrorCode

  constructor(
    code: LogQueryErrorCode,
    status: number,
    message: string,
    details?: LogQueryErrorDetails,
    cause?: unknown
  ) {
    super(details === undefined ? { code, message } : { code, message, details }, status, { cause })
    this.code = code
  }
}

/** The store could not answer: unreachable, slow, refused, or too large to read. */
export class LogStoreUnavailableException extends LogQueryException {
  constructor(cause?: unknown) {
    super('logger.store_unavailable', 503, 'The log store could not answer.', undefined, cause)
  }
}

/** A parameter of the call is not acceptable. Raised before any request is sent. */
export class InvalidLogQueryException extends LogQueryException {
  constructor(parameter: string) {
    super('logger.invalid_query', 400, 'The log query is not valid.', { parameter })
  }
}

/** A parameter of the call is past a bound. Raised before any request is sent. */
export class LogQueryLimitExceededException extends LogQueryException {
  constructor(parameter: string) {
    super('logger.limit_exceeded', 400, 'The log query is past a limit.', { parameter })
  }
}

/** A read of event names, asked of a surface whose `eventNameField` is `false`. */
export class LogEventNamesNotEnabledException extends LogQueryException {
  constructor() {
    super('logger.not_configured', 503, 'Event names are not enabled.', {
      parameter: 'eventNameField'
    })
  }
}

/** No store is configured, so there is nothing to read. */
export class LogStoreNotConfiguredException extends LogQueryException {
  constructor() {
    super('logger.not_configured', 503, 'No log store is configured.')
  }
}
