/**
 * Public API of `@bymax-one/nest-logger` (server entry).
 *
 * Exposes the dynamic module, the logger + context services, the default
 * destination, the public option/contract types, the DI tokens, and the
 * convenience re-exports from the shared subpath. Internal utilities
 * (`otel-detector`, `trace-context.mixin`, `pino-factory`, the module builder)
 * are intentionally NOT exported — they are implementation details.
 */

// Module
export { BymaxLoggerModule } from './logger.module'

// Services
export { PinoLoggerService } from './services/pino-logger.service'
export { LogContextService } from './services/log-context.service'

// Destinations
export { DefaultStdoutDestination } from './destinations/default-stdout.destination'
export { PrettyDevDestination } from './destinations/pretty-dev.destination'
export type { PrettyViewOptions } from './destinations/pretty-dev.destination'

// HTTP integration (interceptor, filter, middleware)
export { HttpExceptionFilter } from './filters/http-exception.filter'
export { HttpLoggingInterceptor } from './interceptors/http-logging.interceptor'
// Two wiring helpers, and the difference between them is WHERE the mount lands.
// `applyAccessLog(app)` mounts from `main.ts`, ahead of the body parser, so a
// request the parser rejects still produces a line; `applyRequestIdMiddleware`
// mounts through `configure(consumer)`, which NestJS registers after the parser.
// `HttpAccessLogMiddleware` is exported alongside them because a consumer with
// its own bootstrap sequence has to be able to mount it directly — without the
// class, the early mount is impossible to express. Wiring both helpers is safe:
// neither the correlation id nor the access-log line is produced twice.
export { applyAccessLog } from './middlewares/apply-access-log'
export { applyRequestIdMiddleware } from './middlewares/apply-request-id-middleware'
export { HttpAccessLogMiddleware } from './middlewares/http-access-log.middleware'
export { RequestIdMiddleware } from './middlewares/request-id.middleware'

// nest-core integration
// Matches `@bymax-one/nest-core`'s `BYMAX_UNEXPECTED_ERROR_SINK` contract by
// shape, so the consumer binds it to that token without this package importing
// nest-core.
export { PinoUnexpectedErrorSink } from './sinks/pino-unexpected-error.sink'

// Capability contract (nest-core integration, declared locally)
export { LoggerCapabilitiesContributor } from './capabilities/logger-capabilities.contributor'
export { BYMAX_LOGGER_CAPABILITIES } from './capabilities/capability-contract'
export type {
  ILoggerCapabilityContribution,
  ILoggerCapabilityEntry
} from './capabilities/capability-contract'

// Decorators
export { InjectLogger } from './decorators/inject-logger.decorator'
export { LogContext, LOG_CONTEXT_METADATA_KEY } from './decorators/log-context.decorator'
export { LogPerformance } from './decorators/log-performance.decorator'

// Interfaces and contracts
// The per-request context bag is exported as `LogContextBag` (the bare
// `LogContext` name belongs to the class-level decorator above) so consumers can
// type `LogContextService.run()` / `.set()` arguments. `ResolvedBymaxLoggerModuleOptions`
// is exported because it surfaces in the public `.d.ts` of the interceptor/middleware
// constructors. The `Loggable*` HTTP contracts are exported for the same reason:
// they type `RequestIdMiddleware.use()`, so a consumer calling it directly needs
// to be able to name them.
export type {
  ILogDestination,
  IncomingHeaders,
  LoggableRequest,
  LoggableResponse,
  NextHandler,
  BymaxLoggerModuleOptions,
  BymaxLoggerModuleAsyncOptions,
  BymaxLoggerModuleOptionsFactory,
  ResolvedBymaxLoggerModuleOptions,
  ErrorOwnFieldsMode,
  HttpOptions,
  OtelOptions,
  IUnexpectedErrorSink,
  UnexpectedErrorReport,
  DeliveryState,
  ILoggerObservability,
  IAccessLogExclusion,
  IAccessLogExclusions,
  TruncationReason,
  LogContext as LogContextBag
} from './interfaces'

// DI tokens
export {
  LOGGER_OPTIONS_TOKEN,
  LOGGER_PINO_INSTANCE_TOKEN,
  LOGGER_DESTINATIONS_TOKEN,
  LOGGER_REDACTOR_TOKEN,
  LOGGER_OBSERVABILITY_TOKEN,
  LOGGER_ACCESS_LOG_EXCLUSIONS_TOKEN,
  LOG_CONTEXT_TOKEN
} from './constants/injection-tokens.constants'

// Constants
// `REDACT_COMMON_FIELDS` is the canonical NAME list the default redactor matches
// at any depth; `DEFAULT_REDACT_PATHS` is its legacy path expansion. Exported so a
// consumer extends the defaults by reference instead of copying the names.
export {
  DEFAULT_REDACT_PATHS,
  REDACT_COMMON_FIELDS
} from './constants/default-redact-paths.constants'
// The same check the trace mixin applies before it injects an id, exported so a
// consumer validating an id of its own (a header, a message) applies the same rule.
export { isValidTraceId } from './utils/otel-detector'
// The rule `RequestIdMiddleware` applies to an inbound `x-request-id`.
export { isAcceptableCorrelationId } from './middlewares/request-id.middleware'
// Level maps: `LogEntry.level` is the Pino string LABEL, so a destination that
// needs the numeric code (a database column, a downstream protocol) has to
// convert. Exported so it does not have to hard-code the mapping.
export { PINO_LEVEL_NAMES, PINO_LEVEL_NUMBERS } from './constants/log-levels.constants'

// Shared re-exports (convenience)
// Every shared type is re-exported, not a subset. `LogEntry` is here, so the
// types of its own properties have to be nameable from the same entry point —
// otherwise a consumer can hold `entry.service` but cannot write its type.
export type {
  EmittedDeploymentResource,
  EmittedServiceResource,
  LogEntry,
  LogLevel,
  ReservedLogKey,
  ResolvedServiceMetadata,
  ServiceMetadata,
  BrowserIngestOutcome,
  BrowserReportOutcome,
  ClientContractViolationReport,
  ClientErrorReport,
  ClientHttpMethod,
  ClientNavigationType,
  ClientReport,
  ClientReportBase,
  ClientReportBatch,
  ClientReportCorrelation,
  ClientReportKind,
  ClientWebVitalReport,
  ContractProblem,
  WebVitalName,
  WebVitalRating
} from '../shared'
export {
  LOG_KEYS_CONVENTION_REGEX,
  RESERVED_LOG_KEYS,
  RESERVED_LOG_KEYS_NOT_EMITTED
} from '../shared'
