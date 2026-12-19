/**
 * The module wiring: both registrations validate, neither is global or mounted unless asked, and
 * the read side shows no secret.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { VERSION_NEUTRAL } from '@nestjs/common'
import { PATH_METADATA, VERSION_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'

import { BymaxLoggerModule } from '@bymax-one/nest-logger'

import { CaptureDestination } from './__tests__/ingest.fixtures'
import { BymaxLoggerIngestModule } from './bymax-logger-ingest.module'
import { InvalidLoggerIngestOptionError } from './config/resolve-ingest-options'
import { BrowserIngestController } from './http/browser-ingest.controller'
import { IngestRouteExclusion } from './http/ingest-route-exclusion'
import type { BymaxLoggerIngestModuleOptions } from './interfaces/ingest-options.interface'
import { BrowserIngestConfigReader } from './services/browser-ingest-config.reader'
import { BrowserIngestService } from './services/browser-ingest.service'

const logger = (): ReturnType<typeof BymaxLoggerModule.forRoot> =>
  BymaxLoggerModule.forRoot({
    service: { name: 'ingest-module', version: '1.0.0' },
    destinations: [new CaptureDestination()]
  })

describe('BymaxLoggerIngestModule', () => {
  it('registers with no options: no route, not global, the two services exported', () => {
    const registered = BymaxLoggerIngestModule.forRoot()

    expect(registered.global).toBe(false)
    expect(registered.controllers).toEqual([])
    expect(registered.providers).not.toContain(IngestRouteExclusion)
    expect(registered.exports).toEqual([BrowserIngestService, BrowserIngestConfigReader])
    expect(BymaxLoggerIngestModule.forRoot({ isGlobal: true }).global).toBe(true)
  })

  it('mounts the route at its path, for every version', () => {
    const registered = BymaxLoggerIngestModule.forRoot({ controller: true, path: 'browser' })

    expect(registered.controllers).toEqual([BrowserIngestController])
    expect(registered.providers).toContain(IngestRouteExclusion)
    expect(Reflect.getMetadata(PATH_METADATA, BrowserIngestController)).toBe('browser')
    expect(Reflect.getMetadata(VERSION_METADATA, BrowserIngestController)).toBe(VERSION_NEUTRAL)
  })

  it.each<[string, string, boolean]>([
    ['different paths', 'second', false],
    ['the same path', 'first', true]
  ])('answers two registrations with %s at boot', async (_case, path, starts) => {
    const ref = await Test.createTestingModule({
      imports: [
        logger(),
        BymaxLoggerIngestModule.forRoot({ controller: true, path: 'first' }),
        BymaxLoggerIngestModule.forRoot({ controller: true, path })
      ]
    }).compile()

    const outcome = await ref.init().then(
      () => 'started',
      (error: Error) => error.message
    )

    expect(outcome).toContain(starts ? 'started' : 'registered twice with different paths')
    await ref.close()
  })

  it('validates at forRoot', () => {
    expect(() => BymaxLoggerIngestModule.forRoot({ maxBodyBytes: 1 })).toThrow(
      InvalidLoggerIngestOptionError
    )
  })

  it('takes the route from the registration and the rest from the factory', async () => {
    const ref = await Test.createTestingModule({
      imports: [
        logger(),
        BymaxLoggerIngestModule.forRootAsync({
          controller: true,
          path: 'async-reports',
          useFactory: () => ({ maxReportsPerBatch: 5 })
        })
      ]
    }).compile()

    expect(ref.get(BrowserIngestConfigReader).describeConfig()).toMatchObject({
      controller: true,
      path: 'async-reports',
      maxReportsPerBatch: 5
    })
    await ref.close()
  })

  it('defaults forRootAsync to no route, and validates what the factory returns', async () => {
    const registered = BymaxLoggerIngestModule.forRootAsync({ useFactory: () => ({}) })
    expect([registered.global, registered.controllers]).toEqual([false, []])
    expect(
      BymaxLoggerIngestModule.forRootAsync({ useFactory: () => ({}), isGlobal: true }).global
    ).toBe(true)

    await expect(
      Test.createTestingModule({
        imports: [
          logger(),
          BymaxLoggerIngestModule.forRootAsync({ useFactory: () => ({ maxBodyBytes: 1 }) })
        ]
      }).compile()
    ).rejects.toThrow(InvalidLoggerIngestOptionError)
  })

  it.each<[BymaxLoggerIngestModuleOptions, Record<string, unknown>]>([
    [{}, { customLimiter: false, clientKeyConfigured: false }],
    [
      {
        allowedOrigins: ['https://shop.example'],
        limiter: { consume: () => ({ allowed: true }) },
        clientKeySecret: 'a-client-key-secret-of-enough-bytes'
      },
      { customLimiter: true, clientKeyConfigured: true, allowedOrigins: ['https://shop.example'] }
    ]
  ])('describes the configuration in force and no secret', async (options, expected) => {
    const ref = await Test.createTestingModule({
      imports: [logger(), BymaxLoggerIngestModule.forRoot(options)]
    }).compile()

    const view = ref.get(BrowserIngestConfigReader).describeConfig()

    expect(view).toEqual({
      controller: false,
      path: 'client-reports',
      maxBodyBytes: 65_536,
      maxReportsPerBatch: 20,
      sampleRates: { error: 1, contract_violation: 1, web_vital: 0.1 },
      rateLimit: { batchesPerMinute: 12, reportsPerMinute: 60 },
      maxReportsPerSecond: 50,
      duplicateWindowSeconds: 60,
      maxDuplicatesPerWindow: 3,
      ...expected
    })
    await ref.close()
  })

  it('moves no route when it mounts none', () => {
    BymaxLoggerIngestModule.forRoot({ controller: true, path: 'kept' })
    BymaxLoggerIngestModule.forRoot({ path: 'other' })

    expect(BrowserIngestController.mountedAt).toBe('kept')
  })

  it('mounts the route asked of the async registration, before its factory runs', () => {
    const registered = BymaxLoggerIngestModule.forRootAsync({
      controller: true,
      path: 'later',
      useFactory: () => ({})
    })

    expect(registered.controllers).toEqual([BrowserIngestController])
    expect(BrowserIngestController.mountedAt).toBe('later')
  })
})
