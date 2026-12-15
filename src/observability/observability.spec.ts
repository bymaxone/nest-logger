/**
 * Pins the observability subpath: the two Prometheus counters read the logger's counts at scrape
 * time, as the growth since the last scrape, with a closed set of labels and a series for each
 * reason from the first scrape; the readiness check is `up` with a healthy destination and `down`
 * without, with counts only in its details; both providers carry the markers `nest-core` discovers.
 *
 * Layer: server, tests. Reads a real `@prometheus-io/client` registry.
 */
import 'reflect-metadata'
import type { ModuleRef } from '@nestjs/core'
import { BYMAX_HEALTH_INDICATOR_METADATA } from '@bymax-one/nest-core/health'
import { BYMAX_METRICS_CONTRIBUTOR_METADATA } from '@bymax-one/nest-core/metrics'
import { BrowserIngestTally } from '../ingest/services/browser-ingest-tally.service'
import { METRICS_CAPABILITY_MARKER } from '../server/capabilities/capability-markers'
import type { DeliveryState, ILoggerObservability, TruncationReason } from '@bymax-one/nest-logger'
import { Registry } from '@prometheus-io/client'

import {
  BymaxLoggerObservabilityModule,
  LOGGER_HEALTH_INDICATOR_NAME,
  LoggerHealthIndicator,
  LoggerMetricsContributor
} from './index'

/** A logger view whose counts the test moves. */
class FakeObservability implements ILoggerObservability {
  entrySize = 0
  stringLength = 0
  errors = 0
  dropped = 0
  state: DeliveryState = {
    destinations: 1,
    failedInit: 0,
    writeFailing: 0,
    hasHealthySink: true
  }

  truncatedTotal(reason: TruncationReason): number {
    return reason === 'max_entry_size' ? this.entrySize : this.stringLength
  }

  destinationErrorTotal(): number {
    return this.errors
  }

  destinationDroppedTotal(): number {
    return this.dropped
  }

  deliveryState(): DeliveryState {
    return this.state
  }
}

async function scrape(registry: Registry): Promise<string> {
  return registry.metrics()
}

const TRUNCATED = 'bymax_logger_entries_truncated_total'
const ERRORS = 'bymax_logger_destination_errors_total'
const DROPPED = 'bymax_logger_destination_dropped_total'

function sample(text: string, line: string): number | undefined {
  const match = text.split('\n').find((row) => row.startsWith(`${line} `))
  return match === undefined ? undefined : Number(match.slice(line.length + 1))
}

/** A `ModuleRef` that finds these tallies, and throws as Nest does when there is none. */
function finding(tallies: BrowserIngestTally[]): ModuleRef {
  const get = jest.fn(() => {
    if (tallies.length === 0) throw new Error('unknown element')
    return tallies
  })
  return { get } as unknown as ModuleRef
}

describe('LoggerMetricsContributor', () => {
  const create = (): {
    observability: FakeObservability
    registry: Registry
    browser: BrowserIngestTally
  } => {
    const observability = new FakeObservability()
    const registry = new Registry()
    const browser = new BrowserIngestTally()
    new LoggerMetricsContributor(observability, finding([browser])).registerMetrics(registry)
    return { observability, registry, browser }
  }

  it('publishes both counters with their help text, as counters', async () => {
    const { registry } = create()

    const text = await scrape(registry)

    expect(text).toContain(`# HELP ${TRUNCATED} Fields of a log entry cut or replaced`)
    expect(text).toContain(`# TYPE ${TRUNCATED} counter`)
    expect(text).toContain(`# HELP ${ERRORS} Writes to a log destination that threw or rejected.`)
    expect(text).toContain(`# TYPE ${ERRORS} counter`)
  })

  it('has a series for each reason at zero from the first scrape', async () => {
    const { registry } = create()

    const text = await scrape(registry)

    expect(sample(text, `${TRUNCATED}{reason="max_entry_size"}`)).toBe(0)
    expect(sample(text, `${TRUNCATED}{reason="max_string_length"}`)).toBe(0)
    expect(sample(text, ERRORS)).toBe(0)
    expect(sample(text, DROPPED)).toBe(0)
  })

  it('shows the counts of the logger, and only the growth since the last scrape is added', async () => {
    const { observability, registry } = create()
    observability.entrySize = 3
    observability.stringLength = 5
    observability.errors = 2
    observability.dropped = 6

    const first = await scrape(registry)
    const second = await scrape(registry)
    observability.entrySize = 4
    observability.errors = 7
    observability.dropped = 10
    const third = await scrape(registry)

    expect(sample(first, `${TRUNCATED}{reason="max_entry_size"}`)).toBe(3)
    expect(sample(first, `${TRUNCATED}{reason="max_string_length"}`)).toBe(5)
    expect(sample(first, ERRORS)).toBe(2)
    expect(sample(first, DROPPED)).toBe(6)
    expect(sample(second, `${TRUNCATED}{reason="max_entry_size"}`)).toBe(3)
    expect(sample(second, ERRORS)).toBe(2)
    expect(sample(second, DROPPED)).toBe(6)
    expect(sample(third, `${TRUNCATED}{reason="max_entry_size"}`)).toBe(4)
    expect(sample(third, `${TRUNCATED}{reason="max_string_length"}`)).toBe(5)
    expect(sample(third, ERRORS)).toBe(7)
    expect(sample(third, DROPPED)).toBe(10)
  })

  it('keeps the label values to the closed set, whatever the counts', async () => {
    const { observability, registry } = create()
    observability.entrySize = 10
    observability.stringLength = 10

    const text = await scrape(registry)

    const reasons = [...text.matchAll(/reason="([^"]*)"/g)].map((match) => match[1])
    expect([...new Set(reasons)].sort()).toEqual(['max_entry_size', 'max_string_length'])
    expect(text).not.toMatch(new RegExp(`${ERRORS}\\{`))
  })

  it('has every browser series at zero before the ingest has seen anything', async () => {
    const { registry } = create()

    const text = await scrape(registry)

    const series = text.split('\n').filter((row) => row.startsWith('bymax_logger_browser_'))
    expect(series).toHaveLength(6 + 3 * 5 + 5 * 3)
    expect(series.every((row) => row.endsWith(' 0'))).toBe(true)
  })

  it('has the browser series at zero without the ingest, and adds up several ingests', async () => {
    const bare = new Registry()
    new LoggerMetricsContributor(new FakeObservability(), finding([])).registerMetrics(bare)
    const first = new BrowserIngestTally()
    const second = new BrowserIngestTally()
    const two = new Registry()
    new LoggerMetricsContributor(new FakeObservability(), finding([first, second])).registerMetrics(
      two
    )
    first.countBatch('accepted')
    second.countBatch('accepted')

    const series = 'bymax_logger_browser_batches_total{outcome="accepted"}'
    expect(sample(await scrape(bare), series)).toBe(0)
    expect(sample(await scrape(two), series)).toBe(2)
  })

  it('adds only the growth of the browser counts, under their labels', async () => {
    const { registry, browser } = create()
    browser.countBatch('rate_limited')
    browser.countReport('error', 'duplicate')
    browser.countVital('LCP', 'poor')
    await scrape(registry)
    browser.countBatch('rate_limited')

    const text = await scrape(registry)

    expect(sample(text, 'bymax_logger_browser_batches_total{outcome="rate_limited"}')).toBe(2)
    expect(
      sample(text, 'bymax_logger_browser_reports_total{kind="error",outcome="duplicate"}')
    ).toBe(1)
    expect(sample(text, 'bymax_logger_browser_web_vitals_total{name="LCP",rating="poor"}')).toBe(1)
  })

  it('refuses to register the same names twice on one registry', () => {
    const { registry } = create()

    expect(() =>
      new LoggerMetricsContributor(new FakeObservability(), finding([])).registerMetrics(registry)
    ).toThrow(/already been registered/)
  })
})

describe('LoggerHealthIndicator', () => {
  const check = async (state: DeliveryState) => {
    const observability = new FakeObservability()
    observability.state = state
    return new LoggerHealthIndicator(observability).check()
  }

  it('is named logger', () => {
    expect(new LoggerHealthIndicator(new FakeObservability()).name).toBe(
      LOGGER_HEALTH_INDICATOR_NAME
    )
    expect(LOGGER_HEALTH_INDICATOR_NAME).toBe('logger')
  })

  it('is up when a destination is healthy, with counts only in its details', async () => {
    const result = await check({
      destinations: 2,
      failedInit: 1,
      writeFailing: 1,
      hasHealthySink: true
    })

    expect(result).toEqual({
      status: 'up',
      details: { destinations: 2, failedInit: 1, writeFailing: 1 }
    })
  })

  it('is down when no destination is healthy, which includes before the first has finished', async () => {
    const result = await check({
      destinations: 0,
      failedInit: 0,
      writeFailing: 0,
      hasHealthySink: false
    })

    expect(result.status).toBe('down')
  })

  /**
   * Given a check that has answered
   * When the `constructor` of the promise it returned is read as an own property
   * Then it is the intrinsic Promise and can be neither written nor reconfigured
   */
  it('answers with a promise whose constructor is fixed', () => {
    const answer = new LoggerHealthIndicator(new FakeObservability()).check()

    expect(Object.getOwnPropertyDescriptor(answer, 'constructor')).toStrictEqual({
      value: Promise,
      writable: false,
      enumerable: false,
      configurable: false
    })
  })
})

describe('the markers and the module', () => {
  it('marks the contributor and the indicator for discovery', () => {
    expect(Reflect.getMetadata(BYMAX_METRICS_CONTRIBUTOR_METADATA, LoggerMetricsContributor)).toBe(
      true
    )
    expect(Reflect.getMetadata(BYMAX_HEALTH_INDICATOR_METADATA, LoggerHealthIndicator)).toBe(true)
  })

  it('provides and exports both', () => {
    const providers = Reflect.getMetadata('providers', BymaxLoggerObservabilityModule) as unknown[]
    const exported = Reflect.getMetadata('exports', BymaxLoggerObservabilityModule) as unknown[]

    expect(providers).toEqual([
      LoggerMetricsContributor,
      LoggerHealthIndicator,
      { provide: METRICS_CAPABILITY_MARKER, useValue: true }
    ])
    expect(exported).toEqual([LoggerMetricsContributor, LoggerHealthIndicator])
  })
})

describe('where the tallies are looked up', () => {
  it('asks every module of the application for them', () => {
    const moduleRef = finding([new BrowserIngestTally()])

    new LoggerMetricsContributor(new FakeObservability(), moduleRef).registerMetrics(new Registry())

    expect(moduleRef.get).toHaveBeenCalledWith(expect.any(Symbol), { strict: false, each: true })
  })
})
