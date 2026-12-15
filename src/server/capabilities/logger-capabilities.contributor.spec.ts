/**
 * Pins the capability contribution of the logger: the fixed set of eight names, the value of each
 * from the resolved options and from which optional module is imported, `logger.ingest` as the one
 * public entry, a lookup that never throws, no option value in the data, and a boot through the
 * real `@bymax-one/nest-core` registry with all three optional modules next to the base module.
 *
 * Layer: server, tests. Boots real Nest applications; no destination does I/O.
 */
import 'reflect-metadata'
import { Module } from '@nestjs/common'
import type { DynamicModule, Type } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'
import { BymaxCoreModule } from '@bymax-one/nest-core'
import { CapabilitiesService } from '@bymax-one/nest-core/capabilities'

import { BymaxLoggerAdminModule } from '../../admin'
import { BymaxLoggerIngestModule } from '../../ingest'
import {
  BymaxLoggerObservabilityModule,
  LoggerHealthIndicator,
  LoggerMetricsContributor
} from '../../observability'
import { resolveOptions } from '../config/resolve-options'
import { LOGGER_OPTIONS_TOKEN } from '../constants/injection-tokens.constants'
import { BymaxLoggerModule } from '../logger.module'
import type { BymaxLoggerModuleOptions } from '../interfaces/logger-module-options.interface'

import { BYMAX_LOGGER_CAPABILITIES } from './capability-contract'
import type { ILoggerCapabilityContribution } from './capability-contract'
import { LoggerCapabilitiesContributor } from './logger-capabilities.contributor'

const service = { name: 'capabilities-spec', version: '9.9.9' }

/** The values by name, from the contribution of a module built with these imports. */
async function contribute(
  options: Partial<BymaxLoggerModuleOptions>,
  imports: Array<DynamicModule | Type<unknown>> = []
): Promise<ILoggerCapabilityContribution> {
  const moduleRef = await Test.createTestingModule({
    imports: [BymaxLoggerModule.forRoot({ service, ...options }), ...imports]
  }).compile()
  await moduleRef.init()
  try {
    return moduleRef.get(LoggerCapabilitiesContributor).contributeCapabilities()
  } finally {
    await moduleRef.close()
  }
}

const enabled = (c: ILoggerCapabilityContribution): Record<string, boolean> =>
  Object.fromEntries(c.capabilities.map((entry) => [entry.name, entry.isEnabled]))

describe('LoggerCapabilitiesContributor — the base module alone', () => {
  it('lists exactly the eight declared names, in order, and none besides', async () => {
    const contribution = await contribute({})
    expect(contribution.capabilities.map((entry) => entry.name)).toEqual([
      ...BYMAX_LOGGER_CAPABILITIES
    ])
  })

  it('turns on the logger and the OpenTelemetry entry, and the optional modules read as off', async () => {
    expect(enabled(await contribute({}))).toEqual({
      logger: true,
      'logger.http': false,
      'logger.exceptions': false,
      'logger.otel': true,
      'logger.destinations': false,
      'logger.ingest': false,
      'logger.admin': false,
      'logger.metrics': false
    })
  })

  it('names the package and the contract revision, with the build-time version', async () => {
    const contribution = await contribute({})
    expect(contribution).toMatchObject({
      contractVersion: 1,
      package: '@bymax-one/nest-logger',
      version: '0.0.0'
    })
  })

  it('marks only logger.ingest public, whether it is on or off', async () => {
    const off = await contribute({})
    const on = await contribute({}, [BymaxLoggerIngestModule.forRoot()])
    for (const contribution of [off, on]) {
      expect(contribution.capabilities.filter((entry) => entry.isPublic === true)).toEqual([
        expect.objectContaining({ name: 'logger.ingest' })
      ])
    }
  })
})

describe('LoggerCapabilitiesContributor — the options', () => {
  it('follows http.isEnabled, and logger.exceptions needs the filter the module registers', async () => {
    expect(enabled(await contribute({ http: { isEnabled: true } }))).toMatchObject({
      'logger.http': true,
      'logger.exceptions': true
    })
    expect(
      enabled(await contribute({ http: { isEnabled: true, shouldCaptureExceptions: false } }))
    ).toMatchObject({ 'logger.http': true, 'logger.exceptions': false })
    expect(
      enabled(await contribute({ http: { isEnabled: false, shouldCaptureExceptions: true } }))
    ).toMatchObject({ 'logger.http': false, 'logger.exceptions': false })
  })

  it('reports logger.exceptions false under forRootAsync, where no filter is registered', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxLoggerModule.forRootAsync({
          useFactory: () => ({ service, http: { isEnabled: true, shouldCaptureExceptions: true } })
        })
      ]
    }).compile()
    await moduleRef.init()
    try {
      const contribution = moduleRef.get(LoggerCapabilitiesContributor).contributeCapabilities()
      expect(enabled(contribution)).toMatchObject({
        'logger.http': true,
        'logger.exceptions': false
      })
    } finally {
      await moduleRef.close()
    }
  })

  it('follows the trace-context option', async () => {
    expect(
      enabled(await contribute({ otel: { shouldAutoInjectTraceContext: false } }))['logger.otel']
    ).toBe(false)
  })

  it('reads logger.destinations from the list the application supplied', async () => {
    const destination = { name: 'sink', write: (): void => undefined }
    expect(enabled(await contribute({ destinations: [destination] }))['logger.destinations']).toBe(
      true
    )
  })

  it('carries no option value, so the data holds only names, booleans and package facts', async () => {
    const contribution = await contribute({
      service: { name: 'secret-service-name', version: '1' }
    })
    expect(JSON.stringify(contribution)).not.toContain('secret-service-name')
    for (const entry of contribution.capabilities) {
      expect(Object.keys(entry).sort()).toEqual(
        entry.isPublic === undefined ? ['isEnabled', 'name'] : ['isEnabled', 'isPublic', 'name']
      )
    }
  })
})

describe('LoggerCapabilitiesContributor — the optional modules', () => {
  const imports = {
    'logger.ingest': (): DynamicModule => BymaxLoggerIngestModule.forRoot(),
    'logger.admin': (): DynamicModule => BymaxLoggerAdminModule.forRoot(),
    'logger.metrics': (): Type<unknown> => BymaxLoggerObservabilityModule
  }

  it.each(Object.entries(imports))(
    '%s is on only when its module is imported',
    async (name, make) => {
      const absent = enabled(await contribute({}))
      const present = enabled(await contribute({}, [make()]))
      expect(absent[name]).toBe(false)
      expect(present[name]).toBe(true)
      for (const other of Object.keys(imports).filter((entry) => entry !== name)) {
        expect(present[other]).toBe(false)
      }
    }
  )

  it('reads every lookup-driven name as false when the lookup throws, and never throws itself', async () => {
    const testing = await Test.createTestingModule({
      providers: [
        { provide: LOGGER_OPTIONS_TOKEN, useValue: resolveOptions({ service }) },
        LoggerCapabilitiesContributor
      ]
    }).compile()
    jest.spyOn(testing.get(ModuleRef), 'get').mockImplementation(() => {
      throw new Error('not found')
    })
    const contribution = testing.get(LoggerCapabilitiesContributor).contributeCapabilities()
    expect(enabled(contribution)).toEqual({
      logger: true,
      'logger.http': false,
      'logger.exceptions': false,
      'logger.otel': true,
      'logger.destinations': false,
      'logger.ingest': false,
      'logger.admin': false,
      'logger.metrics': false
    })
  })
})

describe('LoggerCapabilitiesContributor — metrics provided by the application itself', () => {
  it('reads logger.metrics as on when a non-global logger module is imported and the contributor is listed in the application module', async () => {
    const logger = BymaxLoggerModule.forRoot({ service, isGlobal: false })
    @Module({
      imports: [logger],
      providers: [LoggerMetricsContributor, LoggerHealthIndicator]
    })
    class MetricsFeatureModule {}
    const testing = await Test.createTestingModule({
      imports: [
        logger,
        MetricsFeatureModule,
        BymaxCoreModule.forRoot({ capabilities: { enabled: true } })
      ]
    }).compile()
    await testing.init()
    try {
      const contribution = testing
        .get(LoggerCapabilitiesContributor, { strict: false })
        .contributeCapabilities()
      expect(enabled(contribution)['logger.metrics']).toBe(true)
    } finally {
      await testing.close()
    }
  })

  it('reads logger.metrics as off when nothing lists the contributor, with the discovery service present', async () => {
    const testing = await Test.createTestingModule({
      imports: [
        BymaxLoggerModule.forRoot({ service }),
        BymaxCoreModule.forRoot({ capabilities: { enabled: true } })
      ]
    }).compile()
    await testing.init()
    try {
      const contribution = testing.get(LoggerCapabilitiesContributor).contributeCapabilities()
      expect(enabled(contribution)['logger.metrics']).toBe(false)
    } finally {
      await testing.close()
    }
  })
})

describe('LoggerCapabilitiesContributor — the real core registry', () => {
  let booted: TestingModule

  afterEach(async () => {
    await booted.close()
  })

  it('boots with the base module and all three optional modules, past the distinctness check', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxLoggerModule.forRoot({ service }),
        BymaxLoggerIngestModule.forRoot(),
        BymaxLoggerAdminModule.forRoot(),
        BymaxLoggerObservabilityModule,
        BymaxCoreModule.forRoot({ capabilities: { enabled: true } })
      ]
    }).compile()
    booted = moduleRef
    await expect(booted.init()).resolves.toBeDefined()
    expect(booted.get(CapabilitiesService).getPublicDocument()).toMatchObject({
      capabilities: { 'logger.ingest': true }
    })
  })

  it('shows logger.ingest as false in the public document when the ingest is not imported', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxLoggerModule.forRoot({ service }),
        BymaxCoreModule.forRoot({ capabilities: { enabled: true } })
      ]
    }).compile()
    booted = moduleRef
    await booted.init()
    expect(booted.get(CapabilitiesService).getPublicDocument().capabilities).toEqual({
      'core.openapi': false,
      'logger.ingest': false
    })
  })
})
