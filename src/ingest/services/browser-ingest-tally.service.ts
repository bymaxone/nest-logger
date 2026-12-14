/**
 * Holds the counts of the browser report ingest. Every key comes from a closed set.
 *
 * Layer: ingest, services.
 */
import { Injectable } from '@nestjs/common'

import type {
  BrowserIngestOutcome,
  BrowserReportOutcome,
  ClientReportKind,
  IBrowserIngestTally,
  WebVitalName,
  WebVitalRating
} from '@bymax-one/nest-logger/shared'

/** The in-memory {@link IBrowserIngestTally}. */
@Injectable()
export class BrowserIngestTally implements IBrowserIngestTally {
  private readonly totals = new Map<string, number>()

  countBatch(outcome: BrowserIngestOutcome): void {
    this.add(`batch ${outcome}`)
  }

  countReport(kind: ClientReportKind, outcome: BrowserReportOutcome): void {
    this.add(`report ${kind} ${outcome}`)
  }

  countVital(name: WebVitalName, rating: WebVitalRating): void {
    this.add(`vital ${name} ${rating}`)
  }

  batchTotal(outcome: BrowserIngestOutcome): number {
    return this.read(`batch ${outcome}`)
  }

  reportTotal(kind: ClientReportKind, outcome: BrowserReportOutcome): number {
    return this.read(`report ${kind} ${outcome}`)
  }

  vitalTotal(name: WebVitalName, rating: WebVitalRating): number {
    return this.read(`vital ${name} ${rating}`)
  }

  private add(key: string): void {
    this.totals.set(key, this.read(key) + 1)
  }

  private read(key: string): number {
    return this.totals.get(key) ?? 0
  }
}
