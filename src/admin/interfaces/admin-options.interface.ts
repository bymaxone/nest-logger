/**
 * Options of the log query surface.
 *
 * Layer: admin, interfaces. Every field is optional: with no `storeUrl` the module registers and
 * every read answers `logger.not_configured`.
 */

/** The `fetch` the surface sends with; a replacement lets a test or a proxy stand in. */
export type LogQueryFetch = (
  url: string,
  init: { method: 'GET'; redirect: 'error'; headers: Record<string, string>; signal: AbortSignal }
) => Promise<{
  ok: boolean
  status: number
  body: ReadableStream<Uint8Array> | null
}>

/** What the host passes to `BymaxLoggerAdminModule.forRoot`. */
export interface BymaxLoggerAdminModuleOptions {
  /** Base URL of the store, absolute http or https, with no credentials, query or fragment. */
  storeUrl?: string | undefined
  /** Value of the `Authorization` header, sent as is; never logged and never returned. */
  authorization?: string | undefined
  /** Labels and values every query is limited to, appended to every selector. */
  selector?: Readonly<Record<string, string>>
  /** Longest window one query may span, in milliseconds. */
  maxWindowMs?: number
  /** Most entries one page may return. */
  maxLimit?: number
  /** Milliseconds one request to the store may take. */
  timeoutMs?: number
  /** Bytes read from one response before it is refused. */
  maxResponseBytes?: number
  /** How long the store keeps entries, as the application knows it; only reported. */
  retentionHours?: number
  /**
   * The line field the logger writes the event name to: the `eventNameField` of the logger options.
   * Default `'event.name'`; `false` when the logger writes none, which turns the event name off here.
   */
  eventNameField?: string | false
  /** Replacement for the global `fetch`. */
  fetch?: LogQueryFetch
  /** Register globally. Default `false`. */
  isGlobal?: boolean
}

/** The options after validation: every bound is set. */
export interface ResolvedLoggerAdminOptions {
  readonly storeUrl: string | undefined
  readonly authorization: string | undefined
  readonly selector: Readonly<Record<string, string>>
  readonly maxWindowMs: number
  readonly maxLimit: number
  readonly timeoutMs: number
  readonly maxResponseBytes: number
  readonly retentionHours: number | undefined
  readonly eventNameField: string | undefined
  readonly fetch: LogQueryFetch | undefined
  readonly isGlobal: boolean
}
