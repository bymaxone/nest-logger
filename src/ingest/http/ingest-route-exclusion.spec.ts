/**
 * Which requests the access log leaves out for the mounted route.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { RequestMethod } from '@nestjs/common'
import { ApplicationConfig } from '@nestjs/core'

import type { IAccessLogExclusion } from '@bymax-one/nest-logger'

import { resolveIngestOptions } from '../config/resolve-ingest-options'
import { BrowserIngestController } from './browser-ingest.controller'
import { IngestRouteExclusion } from './ingest-route-exclusion'

function registered(application: ApplicationConfig, path = 'client-reports'): IAccessLogExclusion {
  const added: IAccessLogExclusion[] = []
  BrowserIngestController.mountAt(path)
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

  it.each<[string, RequestMethod, RegExp, string, string]>([
    [
      'the route',
      RequestMethod.POST,
      /^\/client-reports\/?$/i,
      '/client-reports',
      '/api/client-reports'
    ],
    [
      'every method of it',
      RequestMethod.ALL,
      /^\/client-reports\/?$/i,
      '/client-reports',
      '/api/client-reports'
    ],
    [
      'another method of it',
      RequestMethod.GET,
      /^\/client-reports\/?$/i,
      '/api/client-reports',
      '/client-reports'
    ],
    [
      'another route',
      RequestMethod.POST,
      /^\/health\/?$/i,
      '/api/client-reports',
      '/client-reports'
    ],
    [
      'what is under it',
      RequestMethod.POST,
      /^\/client-reports\/.*$/i,
      '/client-reports',
      '/api/client-reports'
    ]
  ])(
    '17: excludes only the served path when the prefix leaves out %s',
    (_case, requestMethod, pathRegex, served, other) => {
      const application = new ApplicationConfig()
      application.setGlobalPrefix('api')
      application.setGlobalPrefixOptions({
        exclude: [{ path: '', pathRegex, requestMethod } as never]
      })
      const exclusion = registered(application)

      expect(exclusion.excludes('POST', served)).toBe(true)
      expect(exclusion.excludes('POST', other)).toBe(false)
    }
  )

  it.each<[string, RegExp[]]>([
    ['no exclusion at all', []],
    ['an exclusion of the route', [/^\/client-reports\/?$/i]],
    ['an exclusion of another route', [/^\/health\/?$/i]]
  ])(
    '17: serves the route at its own path when the prefix is empty and there is %s',
    (_case, regexes) => {
      const application = new ApplicationConfig()
      application.setGlobalPrefixOptions({
        exclude: regexes.map(
          (pathRegex) => ({ path: '', pathRegex, requestMethod: RequestMethod.POST }) as never
        )
      })
      const exclusion = registered(application)

      expect(exclusion.excludes('POST', '/client-reports')).toBe(true)
      expect(exclusion.excludes('POST', '/api/client-reports')).toBe(false)
    }
  )

  it('refuses to start when the route was mounted at another path', () => {
    const exclusion = new IngestRouteExclusion(
      resolveIngestOptions({ controller: true, path: 'first' }),
      { add: () => undefined, excludes: () => false },
      new ApplicationConfig()
    )
    BrowserIngestController.mountAt('second')

    expect(() => exclusion.onModuleInit()).toThrow('registered twice with different paths')
  })

  it.each([
    ['//api/v1//', '//api/v1//client-reports', '/api/v1/client-reports'],
    ['api//', '/api//client-reports', '/api/client-reports'],
    ['//api', '//api/client-reports', '/api/client-reports'],
    ['/', '/client-reports', '//client-reports']
  ])('17: joins the prefix "%s" as NestJS does', (prefix, served, other) => {
    const application = new ApplicationConfig()
    const exclusion = registered(application)

    application.setGlobalPrefix(prefix)

    expect(exclusion.excludes('POST', served)).toBe(true)
    expect(exclusion.excludes('POST', other)).toBe(false)
  })

  // Express folds no other letter onto an ASCII one: a long s is not an s.
  it('17: does not take a long s for the s of the route', () => {
    expect(registered(new ApplicationConfig()).excludes('POST', '/client-reportſ')).toBe(false)
  })
})
