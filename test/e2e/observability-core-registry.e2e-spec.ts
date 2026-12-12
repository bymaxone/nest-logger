/**
 * E2E: the counters of the observability subpath on the registry `@bymax-one/nest-core` serves. The
 * application imports the real `BymaxCoreModule` with metrics on and registers nothing by hand: core
 * finds the contributor, and both counters are on the instance behind `BYMAX_METRICS_REGISTRY` and in
 * the text of `GET /metrics`.
 *
 * Layer: e2e, server (`BymaxLoggerObservabilityModule`, `BymaxCoreModule`).
 */
import 'reflect-metadata'
import type { AddressInfo } from 'node:net'

import { BYMAX_METRICS_REGISTRY, BymaxCoreModule } from '@bymax-one/nest-core'
import type { MetricsRegistry } from '@bymax-one/nest-core/metrics'
import { BymaxLoggerModule } from '@bymax-one/nest-logger'
import { BymaxLoggerObservabilityModule } from '@bymax-one/nest-logger/observability'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

const NAMES = ['bymax_logger_entries_truncated_total', 'bymax_logger_destination_errors_total']

describe('Logger E2E — the counters on the registry of nest-core', () => {
  it('registers on the one registry core serves at GET /metrics', async () => {
    @Module({
      imports: [
        BymaxCoreModule.forRoot({ metrics: { enabled: true } }),
        BymaxLoggerModule.forRoot({
          service: { name: 'e2e-core-registry', version: '0.0.0' },
          destinations: [{ name: 'quiet', write: () => undefined }]
        }),
        BymaxLoggerObservabilityModule
      ]
    })
    class AppModule {}

    const app = await NestFactory.create(AppModule, { logger: false })
    await app.listen(0, '127.0.0.1')
    const { port } = app.getHttpServer().address() as AddressInfo
    const registry = app.get<MetricsRegistry>(BYMAX_METRICS_REGISTRY)

    const scraped = await (await fetch(`http://127.0.0.1:${port}/metrics`)).text()
    const registered = NAMES.map((name) => registry.getSingleMetric(name) !== undefined)
    await app.close()

    expect(registered).toEqual([true, true])
    for (const name of NAMES) expect(scraped).toContain(`# TYPE ${name} counter`)
  })
})
