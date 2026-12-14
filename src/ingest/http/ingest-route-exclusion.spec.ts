/**
 * Which requests the access log leaves out for the mounted route.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { RequestMethod } from '@nestjs/common'
import { ApplicationConfig } from '@nestjs/core'

import type { IAccessLogExclusion } from '@bymax-one/nest-logger'

import { resolveIngestOptions } from '../config/resolve-ingest-options'
import { IngestRouteExclusion } from './ingest-route-exclusion'

function registered(application: ApplicationConfig, path = 'client-reports'): IAccessLogExclusion {
  const added: IAccessLogExclusion[] = []
  new IngestRouteExclusion(
    resolveIngestOptions({ controller: true, path }),
    { add: (exclusion) => added.push(exclusion), excludes: () => false },
    application
  ).onModuleInit()
  return added[0] as IAccessLogExclusion
}

describe('IngestRouteExclusion', () => {
  it('17: excludes a POST of the route, however Express would match it', () => {
    const exclusion = registered(new ApplicationConfig())

    for (const path of ['/client-reports', '/client-reports/', '/Client-Reports']) {
      expect(exclusion.excludes('POST', path)).toBe(true)
    }
    expect(exclusion.excludes('GET', '/client-reports')).toBe(false)
    expect(exclusion.excludes('POST', '/client-reports/x')).toBe(false)
    expect(exclusion.excludes('POST', '/client')).toBe(false)
    expect(exclusion.excludes('POST', '/')).toBe(false)
  })

  it('17: reads the global prefix when the request is made', () => {
    const application = new ApplicationConfig()
    const exclusion = registered(application, 'Telemetry/browser')

    application.setGlobalPrefix('/api/')

    expect(exclusion.excludes('POST', '/api/telemetry/browser')).toBe(true)
    expect(exclusion.excludes('POST', '/telemetry/browser')).toBe(false)
  })

  it('17: also excludes the bare path when some route is outside the prefix', () => {
    const application = new ApplicationConfig()
    application.setGlobalPrefix('api')
    application.setGlobalPrefixOptions({
      exclude: [{ path: 'client-reports', requestMethod: RequestMethod.POST } as never]
    })
    const exclusion = registered(application)

    expect(exclusion.excludes('POST', '/client-reports')).toBe(true)
    expect(exclusion.excludes('POST', '/api/client-reports')).toBe(true)
  })
})
