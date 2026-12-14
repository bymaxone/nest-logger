/**
 * The counts of the browser report ingest, which the `/ingest` subpath holds and the
 * `/observability` subpath reads.
 *
 * Layer: shared, types.
 */
import type {
  BrowserIngestOutcome,
  BrowserReportOutcome,
  ClientReportKind,
  WebVitalName,
  WebVitalRating
} from './client-report.type'

/** Running totals since startup. */
export interface IBrowserIngestTally {
  countBatch(outcome: BrowserIngestOutcome): void
  countReport(kind: ClientReportKind, outcome: BrowserReportOutcome): void
  countVital(name: WebVitalName, rating: WebVitalRating): void
  batchTotal(outcome: BrowserIngestOutcome): number
  reportTotal(kind: ClientReportKind, outcome: BrowserReportOutcome): number
  vitalTotal(name: WebVitalName, rating: WebVitalRating): number
}
