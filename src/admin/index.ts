/**
 * Public barrel of the `@bymax-one/nest-logger/admin` subpath: read-only queries over a log store.
 *
 * Kept out of the main entry on purpose: importing this subpath is a reviewable act, and an
 * application that never wires it carries none of it. The library owns the mechanism; the routes
 * and the guards that protect them belong to the application.
 *
 * @layer public-api
 */
export { BymaxLoggerAdminModule } from './bymax-logger-admin.module'
export type { BymaxLoggerAdminModuleAsyncOptions } from './bymax-logger-admin.module'
export { BYMAX_LOGGER_ADMIN_OPTIONS } from './admin.constants'
export { LogQueryService } from './services/log-query.service'
export { describeLoggingPolicy } from './describe-logging-policy'
export type { LoggingPolicy } from './describe-logging-policy'
export { InvalidLoggerAdminOptionError } from './config/resolve-admin-options'
export {
  InvalidLogQueryException,
  LOG_QUERY_ERROR_CODES,
  LogEventNamesNotEnabledException,
  LogQueryException,
  LogQueryLimitExceededException,
  LogStoreNotConfiguredException,
  LogStoreUnavailableException
} from './errors/log-query.errors'
export type { LogQueryErrorCode, LogQueryErrorDetails } from './errors/log-query.errors'
export type {
  BymaxLoggerAdminModuleOptions,
  LogQueryFetch,
  ResolvedLoggerAdminOptions
} from './interfaces/admin-options.interface'
export type {
  LogCountParams,
  LogEventCount,
  LogEventCounts,
  LogEventParams,
  LogFacets,
  LogLevelBucket,
  LogLevelCounts,
  LogLevelSeries,
  LogOverTimeParams,
  LogQueryConfig,
  LogQueryEntry,
  LogQueryPage,
  LogQueryParams,
  LogQueryTime,
  LogWindowParams
} from './types/log-query.types'
