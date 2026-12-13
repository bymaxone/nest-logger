/**
 * Catch-all HTTP exception filter.
 *
 * Layer: server/filters — a universal `@Catch()` filter that logs any exception
 * escaping the request pipeline and writes a JSON error response. `HttpException`
 * carries its own status/body, except the one the Express adapter rebuilt from a client error, which
 * is answered as that error, or as an unhandled 500 when the error says `expose: false`; an error with the `http-errors` shape that exposes a 4xx
 * (`status` or `statusCode` from 400 to 499 and `expose: true`, as the body parser raises for a
 * body over the limit) keeps that status and its message; anything else is an unhandled 500.
 * The level follows the status: 5xx → error (with a sanitized stack), 4xx → warn.
 *
 * For an `HttpException` the response body is the exception's own `getResponse()`
 * payload (standard NestJS behavior), so callers control what a client sees —
 * never put internal detail in a thrown `HttpException`. A non-`HttpException`
 * always returns the fixed, detail-free `{ statusCode: 500, message: 'Internal
 * server error' }`. The `http-errors` shape answers `{ statusCode, message }`.
 *
 * The logged `url` has its query string stripped (`redactUrlTarget`): query
 * params routinely carry secrets (reset tokens, OAuth codes, signed-URL
 * signatures) and Pino's `redact.paths` cannot scrub a substring inside a string
 * value — so the query must be removed before the URL is logged, exactly as the
 * request interceptor already does.
 *
 * Registered as `APP_FILTER` by `BymaxLoggerModule` when `http.isEnabled` and
 * `http.shouldCaptureExceptions` are both set.
 */
import { Catch, HttpException, HttpStatus, Inject, Optional } from '@nestjs/common'
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common'

import { RESERVED_LOG_KEYS } from '../../shared/constants/reserved-log-keys.constants'
import { LOGGER_OPTIONS_TOKEN } from '../constants/injection-tokens.constants'
import type { LoggableRequest, LoggableResponse } from '../interfaces/http-context.interface'
import type { ResolvedBymaxLoggerModuleOptions } from '../interfaces/logger-module-options.interface'
import { PinoLoggerService } from '../services/pino-logger.service'
import {
  readExposedClientError,
  readRebuiltClientError,
  readRebuiltHiddenError,
  readRebuiltParserError
} from '../utils/exposed-client-error.util'
import type { ExposedClientError } from '../utils/exposed-client-error.util'
import { scrubSecretSegments, withoutRequestSecrets } from '../utils/normalize-url.util'
import { sanitizeError } from '../utils/sanitize-error.util'
import { redactUrlTarget } from '../utils/url-target.util'

/** The request facts every entry the filter writes carries. */
interface RequestFacts {
  readonly method: string
  readonly url: string
  readonly userId: string | undefined
}

/** Body returned when a non-`HttpException` reaches the filter. */
const INTERNAL_ERROR_BODY = {
  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
  message: 'Internal server error'
}

/**
 * Logs and renders any exception that escapes the HTTP request pipeline. It does not answer the
 * exceptions of other transports (GraphQL, microservices, WebSocket gateways).
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  /** The host's own credential-segment patterns (`http.secretPathSegments`). */
  private readonly secretPathSegments: readonly RegExp[]

  /**
   * @param logger - The structured logger exception entries are written to.
   *   Injected by token explicitly: the package is bundled without
   *   `emitDecoratorMetadata`, so implicit class-type injection would not resolve.
   * @param options - Resolved module options, read for `http.secretPathSegments`. Optional, so a
   *   filter built by hand with the logger alone keeps the built-in credential patterns.
   */
  constructor(
    @Inject(PinoLoggerService) private readonly logger: PinoLoggerService,
    @Optional()
    @Inject(LOGGER_OPTIONS_TOKEN)
    options?: ResolvedBymaxLoggerModuleOptions
  ) {
    this.secretPathSegments = options?.http.secretPathSegments ?? []
  }

  /**
   * Log the exception at the status-appropriate level and write the JSON
   * response. Outside HTTP no response is written, and only a WebSocket exception is logged.
   *
   * @param exception - The thrown value (anything).
   * @param host - The arguments host.
   */
  catch(exception: unknown, host: ArgumentsHost): void {
    // Outside HTTP, returning lets Nest answer as with no filter. A gateway counts a bound filter as
    // the answer, so there the error is logged here: before 11.2.7, a throw can end the process.
    if (host.getType<string>() === 'ws') this.logger.error(exception)
    if (host.getType<string>() !== 'http') return
    const ctx = host.switchToHttp()
    const res = ctx.getResponse<LoggableResponse>()
    const req = ctx.getRequest<LoggableRequest>()
    // `id` for an ORM principal, `sub` for a JWT one — see LoggableRequest.
    const userId = req.user?.sub ?? req.user?.id
    // The query string may carry secrets that cannot be redacted inside the logged `url`.
    const url = scrubSecretSegments(redactUrlTarget(req.url), this.secretPathSegments)

    // An error with the `http-errors` shape that exposes a 4xx keeps its status and message: that is
    // how the body parser refuses a body over the limit or in an unsupported encoding. NestJS hands
    // it over rebuilt as an HttpException, so that one is read back first.
    const clientError =
      exception instanceof HttpException
        ? readRebuiltClientError(exception)
        : readExposedClientError(exception)
    if (clientError !== undefined) {
      this.answerClientError(clientError, res, { method: req.method, url, userId }, [
        req.originalUrl,
        req.url
      ])
      return
    }

    const hidden =
      exception instanceof HttpException ? readRebuiltHiddenError(exception) : undefined
    if (exception instanceof HttpException && hidden === undefined) {
      this.answerHttpException(exception, res, req, { method: req.method, url, userId })
      return
    }

    // Any other exception is an unhandled 500, and so is the error NestJS rebuilt but was hidden.
    this.answerUnhandled(hidden ?? exception, res, { method: req.method, url, userId })
  }

  /**
   * Log an `HttpException` at the level of its status and answer it with its own status and body.
   *
   * @param exception - The application's exception, or the one NestJS built for a parser.
   * @param res - The response to write.
   * @param req - The request, read for its URLs.
   * @param request - The request facts every entry carries.
   */
  private answerHttpException(
    exception: HttpException,
    res: LoggableResponse,
    req: LoggableRequest,
    request: RequestFacts
  ): void {
    const { method, url, userId } = request
    const status = exception.getStatus()
    // A parser's message quotes the body, so a fixed text is logged for it.
    const parserError = readRebuiltParserError(exception)
    const metadata = { method, url, status, bodyParserType: parserError?.bodyParserType }
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      // sanitizeError, so that a hostile exception cannot throw here and node_modules/ frames are
      // scrubbed.
      this.logger.errorStructured(
        RESERVED_LOG_KEYS.HTTP_EXCEPTION_UNHANDLED,
        sanitizeError(exception),
        userId,
        metadata
      )
    } else {
      this.logger.warnStructured(
        RESERVED_LOG_KEYS.HTTP_EXCEPTION_HANDLED,
        parserError?.logMessage ??
          withoutRequestSecrets(
            exception.message,
            this.secretPathSegments,
            req.originalUrl,
            req.url
          ),
        userId,
        metadata
      )
    }
    res.status(status).json(exception.getResponse())
  }

  /**
   * Log an exposed client error as handled and answer it with its own status and message.
   *
   * @param clientError - The status and message the error exposes.
   * @param res - The response to write.
   * @param request - The request facts every entry carries.
   * @param rawUrls - The request's own URLs, whose query string a logged message must not carry.
   */
  private answerClientError(
    clientError: ExposedClientError,
    res: LoggableResponse,
    request: RequestFacts,
    rawUrls: ReadonlyArray<string | undefined>
  ): void {
    const { method, url, userId } = request
    // The entry carries the log text, never the message: a body parser words some of its messages
    // with a piece of the request body, and the name redaction cannot censor free text. The
    // response keeps the message, which is the application's concern.
    this.logger.warnStructured(
      RESERVED_LOG_KEYS.HTTP_EXCEPTION_HANDLED,
      withoutRequestSecrets(clientError.logMessage, this.secretPathSegments, ...rawUrls),
      userId,
      {
        method,
        url,
        status: clientError.status,
        bodyParserType: clientError.bodyParserType
      }
    )
    res.status(clientError.status).json({
      statusCode: clientError.status,
      message: clientError.message
    })
  }

  /**
   * Log any other non-`HttpException` as unhandled and answer it with the fixed 500 body.
   *
   * @param exception - The thrown value.
   * @param res - The response to write.
   * @param request - The request facts every entry carries.
   */
  private answerUnhandled(exception: unknown, res: LoggableResponse, request: RequestFacts): void {
    const { method, url, userId } = request
    const status = HttpStatus.INTERNAL_SERVER_ERROR
    this.logger.errorStructured(
      RESERVED_LOG_KEYS.HTTP_EXCEPTION_UNHANDLED,
      sanitizeError(exception),
      userId,
      { method, url, status }
    )
    res.status(status).json(INTERNAL_ERROR_BODY)
  }
}
