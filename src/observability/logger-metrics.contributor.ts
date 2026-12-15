/**
 * The Prometheus counters of the logger, published on the registry `@bymax-one/nest-core` serves.
 *
 * Layer: observability. A provider marked as a metrics contributor: the module that collects the
 * metrics calls `registerMetrics` once at bootstrap, with its registry. The counters read the
 * logger's own counts at scrape time, through the `collect` hook, so a log call pays no more than
 * the increment it always paid, and a scrape pays one pass over a closed set of labels.
 */
import { BymaxMetricsContributor } from '@bymax-one/nest-core/metrics'
import type { IMetricsContributor, MetricsRegistry } from '@bymax-one/nest-core/metrics'
import { Inject, Injectable, SetMetadata } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { Counter } from '@prometheus-io/client'

import { LOGGER_OBSERVABILITY_TOKEN } from '@bymax-one/nest-logger'
import type { ILoggerObservability, TruncationReason } from '@bymax-one/nest-logger'
import {
  BROWSER_INGEST_OUTCOMES,
  BROWSER_REPORT_OUTCOMES,
  CLIENT_REPORT_KINDS,
  LOGGER_BROWSER_INGEST_TALLY_TOKEN,
  WEB_VITAL_NAMES,
  WEB_VITAL_RATINGS
} from '@bymax-one/nest-logger/shared'
import type { IBrowserIngestTally } from '@bymax-one/nest-logger/shared'

import { METRICS_CLASS_METADATA } from './capability-marker'

/** The closed set of values of the `reason` label. */
const TRUNCATION_REASONS: readonly TruncationReason[] = ['max_entry_size', 'max_string_length']

/**
 * A reader of the growth of a count since it was last read, which is what a Prometheus counter is
 * incremented by at each scrape.
 *
 * @param read - Reads the running total.
 * @returns A function that gives the total gained since its previous call.
 */
function growthOf(read: () => number): () => number {
  let last = 0
  return () => {
    const total = read()
    const growth = total - last
    last = total
    return growth
  }
}

/** One series of a counter: its labels and the reader of its growth. */
type Series = [labels: string[], total: () => number]

/**
 * Creates a counter whose series all exist from the first scrape.
 *
 * @param registry - The registry the scrape endpoint serves.
 * @param name - The metric name.
 * @param help - What it counts.
 * @param labelNames - The names of its labels.
 * @param series - Every combination of label values, each with the total it reads.
 */
function labelled(
  registry: MetricsRegistry,
  name: string,
  help: string,
  labelNames: string[],
  series: Series[]
): void {
  const growth: Series[] = series.map(([labels, read]) => [labels, growthOf(read)])
  new Counter({
    name,
    help,
    labelNames,
    registers: [registry],
    collect(): void {
      for (const [labels, next] of growth) this.labels(...labels).inc(next())
    }
  })
}

/**
 * The tallies of the application, one per registration of `/ingest`, and none without it.
 *
 * @param moduleRef - Looks a provider up in any module.
 */
function findTallies(moduleRef: ModuleRef): IBrowserIngestTally[] {
  try {
    return moduleRef.get<IBrowserIngestTally, IBrowserIngestTally>(
      LOGGER_BROWSER_INGEST_TALLY_TOKEN,
      { strict: false, each: true }
    )
  } catch {
    return []
  }
}

/**
 * Registers `bymax_logger_entries_truncated_total{reason}`,
 * `bymax_logger_destination_errors_total`, `bymax_logger_destination_dropped_total` and the three
 * `bymax_logger_browser_*` counters of the `/ingest` subpath on the registry it is given.
 */
@BymaxMetricsContributor()
@SetMetadata(METRICS_CLASS_METADATA, true)
@Injectable()
export class LoggerMetricsContributor implements IMetricsContributor {
  /**
   * @param observability - The counts of the logger, provided by `BymaxLoggerModule`.
   * @param moduleRef - Where the counts of the browser ingest are looked up, if it is registered.
   */
  constructor(
    @Inject(LOGGER_OBSERVABILITY_TOKEN) private readonly observability: ILoggerObservability,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef
  ) {}

  /**
   * Create the counters on `registry`. Each series exists from the first scrape, at zero, so a
   * rate over it never starts from a missing series.
   *
   * @param registry - The registry the scrape endpoint serves.
   */
  registerMetrics(registry: MetricsRegistry): void {
    const observability = this.observability
    const growth = new Map(
      TRUNCATION_REASONS.map((reason) => [
        reason,
        growthOf(() => observability.truncatedTotal(reason))
      ])
    )
    new Counter({
      name: 'bymax_logger_entries_truncated_total',
      help: 'Fields of a log entry cut or replaced for a size bound, by reason.',
      labelNames: ['reason'],
      registers: [registry],
      collect(): void {
        for (const [reason, next] of growth) this.labels(reason).inc(next())
      }
    })
    const errors = growthOf(() => observability.destinationErrorTotal())
    new Counter({
      name: 'bymax_logger_destination_errors_total',
      help: 'Writes to a log destination that threw or rejected.',
      registers: [registry],
      collect(): void {
        this.inc(errors())
      }
    })
    const dropped = growthOf(() => observability.destinationDroppedTotal())
    new Counter({
      name: 'bymax_logger_destination_dropped_total',
      help: 'Entries a log destination dropped on its own: its buffer overflowed or its medium refused them.',
      registers: [registry],
      collect(): void {
        this.inc(dropped())
      }
    })
    this.registerBrowserMetrics(registry)
  }

  private registerBrowserMetrics(registry: MetricsRegistry): void {
    const tallies = findTallies(this.moduleRef)
    const sum = (read: (tally: IBrowserIngestTally) => number): number =>
      tallies.reduce((total, tally) => total + read(tally), 0)
    labelled(
      registry,
      'bymax_logger_browser_batches_total',
      'Batches of browser reports, by outcome.',
      ['outcome'],
      BROWSER_INGEST_OUTCOMES.map((outcome): Series => [
        [outcome],
        (): number => sum((tally) => tally.batchTotal(outcome))
      ])
    )
    labelled(
      registry,
      'bymax_logger_browser_reports_total',
      'Browser reports of accepted batches, by kind and by what became of them.',
      ['kind', 'outcome'],
      CLIENT_REPORT_KINDS.flatMap((kind) =>
        BROWSER_REPORT_OUTCOMES.map((outcome): Series => [
          [kind, outcome],
          (): number => sum((tally) => tally.reportTotal(kind, outcome))
        ])
      )
    )
    labelled(
      registry,
      'bymax_logger_browser_web_vitals_total',
      'Web vitals received, before sampling, by name and rating.',
      ['name', 'rating'],
      WEB_VITAL_NAMES.flatMap((name) =>
        WEB_VITAL_RATINGS.map((rating): Series => [
          [name, rating],
          (): number => sum((tally) => tally.vitalTotal(name, rating))
        ])
      )
    )
  }
}
