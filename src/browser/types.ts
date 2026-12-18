/**
 * The shapes the browser reporter takes and gives.
 *
 * Layer: browser, types. Type only: nothing here reaches the bundle.
 */
import type {
  ClientHttpMethod,
  ClientNavigationType,
  ClientReportKind,
  ContractProblem,
  WebVitalName
} from '@bymax-one/nest-logger/shared'

/** What `createBrowserReporter` needs and may be told. */
export interface BrowserReporterOptions {
  /** A path on this origin that starts with `/`, where the ingest controller is mounted. */
  readonly endpoint: string
  /** The build the page came from: 1 to 64 of `A-Za-z0-9._+-`. */
  readonly release: string
  /** The app, when one release number serves several: the same alphabet and length. */
  readonly app?: string
  /** The route template the page is on, such as `/orders/:id`: never the address with its values. */
  readonly getRoute: () => string
  /** The share of each kind kept, from 0 to 1. A kind left out keeps all. */
  readonly sampleRates?: Readonly<Partial<Record<ClientReportKind, number>>>
  /** The most reports held while waiting, a positive safe integer; the oldest is dropped past it. Default 50. */
  readonly maxQueue?: number
  /** The most reports in one request, a positive safe integer. Default 20. */
  readonly maxBatch?: number
  /** The most bytes of one request body, a positive safe integer. Default 60000. */
  readonly maxBodyBytes?: number
  /** How long a queued report waits for company, in milliseconds, above 0 and at most 2147483647. Default 5000. */
  readonly flushIntervalMs?: number
}

/** What may accompany a reported error. */
export interface BrowserErrorContext {
  /** Whether the code caught the error. Default `true`. */
  readonly handled?: boolean
  /** The `x-request-id` of the call that failed. */
  readonly requestId?: string
  /** The trace id of the call that failed. */
  readonly traceId?: string
}

/** A response that did not match its contract. */
export interface BrowserContractViolationInput {
  readonly method: ClientHttpMethod
  /** The route template of the call, never an address with its values. */
  readonly endpoint: string
  readonly problem: ContractProblem
  readonly status?: number
  /** A JSON pointer to the field at fault. */
  readonly pointer?: string
  readonly expected?: string
  readonly received?: string
  readonly requestId?: string
  readonly traceId?: string
}

/** A measured web vital. */
export interface BrowserWebVitalInput {
  readonly name: WebVitalName
  readonly value: number
  readonly navigationType?: ClientNavigationType
}

/** What `createBrowserReporter` returns. No member throws. */
export interface BrowserReporter {
  /** Reports an error of any kind. */
  reportError(error: unknown, context?: BrowserErrorContext): void
  /** Reports a response that did not match its contract. */
  reportContractViolation(input: BrowserContractViolationInput): void
  /** Reports a web vital. */
  reportWebVital(input: BrowserWebVitalInput): void
  /** Starts reporting what the page does not catch; the function returned stops it. */
  captureGlobalErrors(): () => void
  /** Sends what is queued now, one request after another until it is empty or a request fails. */
  flush(): Promise<void>
  /** Removes every listener and timer; nothing is reported after. */
  stop(): void
}
