/**
 * E2E: the browser reporter against the mounted ingest route, over real HTTP.
 *
 * The page is faked (its listeners, `document.visibilityState`, `navigator.sendBeacon`); the
 * requests are not. Every request the reporter makes, by `fetch` or by beacon, reaches a real
 * Nest application through Node's own `fetch`, so what the route accepts or refuses is what the
 * server decided, not what a stub says. Not run in a real browser.
 *
 * Layer: E2E, browser reporter.
 */
import { Module } from '@nestjs/common'
import type { INestApplication, MiddlewareConsumer, NestModule } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { AddressInfo } from 'node:net'

import {
  applyAccessLog,
  applyRequestIdMiddleware,
  BymaxLoggerModule,
  type ILogDestination
} from '@bymax-one/nest-logger'
import { createBrowserReporter } from '@bymax-one/nest-logger/browser'
import { BymaxLoggerIngestModule } from '@bymax-one/nest-logger/ingest'
import { FakePage } from '../../src/browser/__tests__/fake-page'
import { listeningServer } from './support/listening-server'

const realFetch = globalThis.fetch

class Capture implements ILogDestination {
  readonly name = 'capture'
  readonly entries: Record<string, unknown>[] = []

  write(payload: string): void {
    this.entries.push(JSON.parse(payload) as Record<string, unknown>)
  }

  of(logKey: string): Record<string, unknown>[] {
    return this.entries.filter((entry) => entry['logKey'] === logKey)
  }
}

interface Running {
  app: INestApplication
  base: string
  capture: Capture
}

async function run(accessLog: boolean, prefix?: string): Promise<Running> {
  const capture = new Capture()

  @Module({
    imports: [
      BymaxLoggerModule.forRoot({
        service: { name: 'browser-reporter-e2e', version: '1.0.0' },
        http: { isEnabled: true },
        destinations: [capture]
      }),
      BymaxLoggerIngestModule.forRoot({
        controller: true,
        rateLimit: { batchesPerMinute: 600, reportsPerMinute: 6000 },
        maxReportsPerSecond: 1000,
        sampleRates: { web_vital: 1 }
      })
    ]
  })
  class HostModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
      if (!accessLog) applyRequestIdMiddleware(consumer)
    }
  }

  const ref = await Test.createTestingModule({ imports: [HostModule] }).compile()
  const app = ref.createNestApplication({ logger: false })
  if (prefix !== undefined) app.setGlobalPrefix(prefix)
  if (accessLog) applyAccessLog(app)
  await app.init()
  const server = await listeningServer(app)
  return { app, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, capture }
}

/** The requests a beacon started: it returns before its request is made, so nothing awaits them. */
const beaconRequests: Promise<void>[] = []

/**
 * Waits for every beacon request to finish, then for the entries written on the response's
 * `close`, which can trail the client's promise.
 */
async function settle(): Promise<void> {
  await Promise.all(beaconRequests.splice(0))
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 40)
  })
}

describe.each<[string, boolean, string | undefined, string]>([
  ['the interceptor', false, undefined, '/client-reports'],
  ['applyAccessLog under a global prefix', true, 'api', '/api/client-reports']
])('the browser reporter against %s', (_name, accessLog, prefix, endpoint) => {
  let running: Running
  let page: FakePage
  const statuses: number[] = []
  let beaconLagMs = 0

  beforeAll(async () => {
    running = await run(accessLog, prefix)
  })

  afterAll(async () => {
    await running.app.close()
  })

  beforeEach(() => {
    running.capture.entries.length = 0
    statuses.length = 0
    beaconLagMs = 0
    page = new FakePage()
    page.install()
    page.fetch.mockImplementation(async (url, init) => {
      const response = await realFetch(`${running.base}${url}`, init)
      statuses.push(response.status)
      return response
    })
    page.beacon.mockImplementation((url, blob) => {
      const request = blob.text().then(async (text) => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, beaconLagMs)
        })
        const response = await realFetch(`${running.base}${url}`, {
          method: 'POST',
          headers: { 'content-type': blob.type },
          body: text
        })
        statuses.push(response.status)
      })
      beaconRequests.push(request)
      return true
    })
  })

  afterEach(() => {
    page.uninstall()
  })

  const reporter = (
    extra: Record<string, unknown> = {}
  ): ReturnType<typeof createBrowserReporter> =>
    createBrowserReporter({
      endpoint,
      release: '2.4.0',
      app: 'web',
      getRoute: () => '/sign-in?token=abc#frag',
      ...extra
    })

  it('delivers an error, a contract violation and a web vital, each as its own entry', async () => {
    const sink = reporter()
    sink.reportError(new TypeError('x is undefined'), { handled: false })
    sink.reportContractViolation({
      method: 'GET',
      endpoint: '/users?id=1',
      problem: 'missing_field',
      status: 200,
      pointer: '/items/0'
    })
    sink.reportWebVital({ name: 'LCP', value: 2300, navigationType: 'navigate' })
    await sink.flush()
    await settle()

    expect(statuses).toEqual([204])
    expect(running.capture.of('BROWSER_ERROR_REPORTED')).toHaveLength(1)
    expect(running.capture.of('BROWSER_CONTRACT_VIOLATED')).toHaveLength(1)
    expect(running.capture.of('BROWSER_VITAL_MEASURED')).toHaveLength(1)
    expect(JSON.stringify(running.capture.entries)).not.toContain('token=abc')
    sink.stop()
  })

  it.each([0, 80])(
    'sends what is queued as a plain-text beacon when the page is hidden (request lag %i ms)',
    async (lag) => {
      beaconLagMs = lag
      const sink = reporter()
      sink.reportError(new Error('on the way out'))
      page.visibility = 'hidden'
      page.emit('visibilitychange')
      await settle()

      expect(page.beacon).toHaveBeenCalledTimes(1)
      expect(page.beacon.mock.calls[0]?.[1].type.toLowerCase()).toBe('text/plain;charset=utf-8')
      expect(statuses).toEqual([204])
      expect(running.capture.of('BROWSER_ERROR_REPORTED')).toHaveLength(1)
      sink.stop()
    }
  )

  it('splits long-stack batches by bytes and the server takes every report once', async () => {
    const sink = reporter({ maxQueue: 200, maxBatch: 200 })
    const frames = Array.from(
      { length: 50 },
      (_, i) => `    at fn${i} (https://a.example/${'x'.repeat(150)}.js:1:1)`
    )
    for (let i = 0; i < 60; i += 1) {
      sink.reportError({
        name: 'Error',
        message: `m${i}`,
        stack: `Error: m${i}\n${frames.join('\n')}`
      })
    }
    await sink.flush()
    await settle()

    expect(statuses.length).toBeGreaterThan(1)
    expect(statuses.every((status) => status === 204)).toBe(true)
    const messages = running.capture
      .of('BROWSER_ERROR_REPORTED')
      .map((entry) => JSON.stringify(entry))
    for (let i = 0; i < 60; i += 1)
      expect(messages.filter((text) => text.includes(`"m${i}"`))).toHaveLength(1)
    sink.stop()
  })

  it('accepts a field the helper had to cut', async () => {
    const sink = reporter()
    sink.reportError({ name: 'N'.repeat(500), message: 'M'.repeat(5000) })
    await sink.flush()
    await settle()

    expect(statuses).toEqual([204])
    expect(running.capture.of('BROWSER_ERROR_REPORTED')).toHaveLength(1)
    sink.stop()
  })

  it('does not retry a batch the server refused with a 400', async () => {
    const sink = reporter({ release: '2.4.0' })
    page.fetch.mockImplementationOnce(async (url, init) => {
      const bad = { ...JSON.parse(init.body as string), extra: 1 }
      const response = await realFetch(`${running.base}${url}`, {
        ...init,
        body: JSON.stringify(bad)
      })
      statuses.push(response.status)
      return response
    })
    sink.reportError(new Error('refused'))
    await sink.flush()
    await sink.flush()

    expect(statuses).toEqual([400])
    sink.stop()
  })
})
