/**
 * The batch a browser application posts to the ingest route.
 *
 * Layer: shared, types. An unknown key at any level refuses the whole batch, and no field holds a
 * cookie, a token, a user, a tenant or free-form data.
 */
import type {
  BROWSER_INGEST_OUTCOMES,
  BROWSER_REPORT_OUTCOMES,
  CLIENT_REPORT_KINDS,
  WEB_VITAL_NAMES,
  WEB_VITAL_RATINGS
} from '../constants/browser-ingest.constants'

/** What became of a batch. */
export type BrowserIngestOutcome = (typeof BROWSER_INGEST_OUTCOMES)[number]

/** The kind of a report. */
export type ClientReportKind = (typeof CLIENT_REPORT_KINDS)[number]

/** What became of one report of an accepted batch. */
export type BrowserReportOutcome = (typeof BROWSER_REPORT_OUTCOMES)[number]

/** A measured web vital. */
export type WebVitalName = (typeof WEB_VITAL_NAMES)[number]

/** How a web vital rates. */
export type WebVitalRating = (typeof WEB_VITAL_RATINGS)[number]

/** The method of the backend call a contract violation is about. */
export type ClientHttpMethod =
  'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'TRACE' | 'CONNECT'

/** What was wrong with a response. */
export type ContractProblem =
  'missing_field' | 'unexpected_type' | 'unknown_code' | 'unparseable' | 'other'

/** How the measured page was reached. */
export type ClientNavigationType = 'navigate' | 'reload' | 'back_forward' | 'prerender' | 'restore'

/** The fields every report has. */
export interface ClientReportBase {
  /** When it happened, an ISO 8601 instant. */
  occurredAt: string
  /** The client's route template, starting with `/`, with no query and no fragment. */
  route: string
}

/** The identifiers that tie a report to a backend call. */
export interface ClientReportCorrelation {
  /** The request id of the failed backend call, under the rule of the `x-request-id` header. */
  requestId?: string
  /** Its trace id, 32 lower-case hexadecimal characters. */
  traceId?: string
}

/** An error raised in the browser. */
export interface ClientErrorReport extends ClientReportBase, ClientReportCorrelation {
  kind: 'error'
  name: string
  message: string
  stack?: string
  handled: boolean
}

/** A response that does not match the contract the client was built against. */
export interface ClientContractViolationReport extends ClientReportBase, ClientReportCorrelation {
  kind: 'contract_violation'
  method: ClientHttpMethod
  endpoint: string
  status?: number
  problem: ContractProblem
  pointer?: string
  /** A type name, never a value. */
  expected?: string
  /** A type name, never a value. */
  received?: string
}

/** One web vital measurement. */
export interface ClientWebVitalReport extends ClientReportBase {
  kind: 'web_vital'
  name: WebVitalName
  /** Milliseconds, or the unitless score for `CLS`. */
  value: number
  navigationType?: ClientNavigationType
}

/** One report of a batch. */
export type ClientReport = ClientErrorReport | ClientContractViolationReport | ClientWebVitalReport

/** The body of one ingest request. */
export interface ClientReportBatch {
  v: 1
  /** The build identifier of the browser application. */
  release: string
  app?: string
  reports: ClientReport[]
}
