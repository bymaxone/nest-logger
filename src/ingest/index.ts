/**
 * `@bymax-one/nest-logger/ingest`: takes the reports of a browser application into the log.
 *
 * @layer public-api
 */
export { BymaxLoggerIngestModule } from './bymax-logger-ingest.module'
export type { BymaxLoggerIngestModuleAsyncOptions } from './bymax-logger-ingest.module'
export { InvalidLoggerIngestOptionError } from './config/resolve-ingest-options'
export { BrowserIngestController } from './http/browser-ingest.controller'
export { toHttpAnswer } from './http/to-http-answer'
export type { BymaxLoggerIngestModuleOptions } from './interfaces/ingest-options.interface'
export type {
  BrowserIngestAdmission,
  BrowserIngestCaller,
  BrowserIngestClient,
  BrowserIngestConfigView,
  BrowserIngestInput,
  BrowserIngestResult
} from './interfaces/ingest.interface'
export type {
  BrowserIngestLimitDecision,
  BrowserIngestLimitRequest,
  IBrowserIngestLimiter
} from './interfaces/limiter.interface'
export { BrowserIngestConfigReader } from './services/browser-ingest-config.reader'
export { BrowserIngestService } from './services/browser-ingest.service'
export { BROWSER_INGEST_OUTCOMES } from '@bymax-one/nest-logger/shared'
export type {
  BrowserIngestOutcome,
  ClientContractViolationReport,
  ClientErrorReport,
  ClientReport,
  ClientReportBatch,
  ClientWebVitalReport
} from '@bymax-one/nest-logger'
