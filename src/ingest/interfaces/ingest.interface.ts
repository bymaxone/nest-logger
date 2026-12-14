/**
 * What the ingest is given and what it answers.
 *
 * Layer: ingest, interfaces.
 */
import type { BrowserIngestOutcome, ClientReportKind } from '@bymax-one/nest-logger'

/** What the request says about its sender. */
export interface BrowserIngestClient {
  /** The address as the framework reports it. It is hashed, and never logged. */
  ip: string
  userAgent: string | undefined
  origin: string | undefined
  secFetchSite: string | undefined
  host: string
}

/** Who sent it, from the host's own verified session. Never from the body. */
export interface BrowserIngestCaller {
  userId?: string
  tenantId?: string
}

/** One request. */
export interface BrowserIngestInput {
  /** The body: the parsed value, or the text or bytes as read. */
  body: unknown
  /** The bytes of the body as read. */
  bodyBytes: number
  /** The `Content-Type` header. */
  contentType: string | undefined
  client: BrowserIngestClient
  /** Absent for an anonymous sender. */
  caller?: BrowserIngestCaller
}

/** What became of a request. */
export interface BrowserIngestResult {
  outcome: BrowserIngestOutcome
  /** Reports logged. */
  accepted: number
  /** Reports of an accepted batch that were not logged. */
  dropped: number
  retryAfterSeconds?: number
}

/** A request whose headers passed, holding what the rest of the handling needs. */
export interface BrowserIngestAdmission {
  readonly clientKey: string
  readonly userAgent: string | undefined
}

/** The configuration in force. It holds no secret. */
export interface BrowserIngestConfigView {
  controller: boolean
  path: string
  /** Absent when each request is held to its own `Host`. */
  allowedOrigins?: readonly string[]
  maxBodyBytes: number
  maxReportsPerBatch: number
  sampleRates: Readonly<Record<ClientReportKind, number>>
  rateLimit: { batchesPerMinute: number; reportsPerMinute: number }
  maxReportsPerSecond: number
  duplicateWindowSeconds: number
  maxDuplicatesPerWindow: number
  customLimiter: boolean
  clientKeyConfigured: boolean
}
