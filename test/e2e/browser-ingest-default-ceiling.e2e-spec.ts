/**
 * E2E: a batch the default options accept in full must be logged in full.
 *
 * The route admits a batch of up to `maxReportsPerBatch` reports, and the process ceiling counts
 * the reports it logs in one second, so a ceiling below the size of a batch drops part of a batch
 * the route has just answered `204` for. Only the real route, with the defaults and an idle
 * process, shows what a first full batch comes to.
 *
 * Layer: E2E, ingest.
 */
import { Module } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Server } from 'node:net'
import request from 'supertest'

import { BymaxLoggerModule, type ILogDestination } from '@bymax-one/nest-logger'
import { BymaxLoggerIngestModule } from '@bymax-one/nest-logger/ingest'
import { listeningServer } from './support/listening-server'

class CaptureDestination implements ILogDestination {
  readonly name = 'capture'
  readonly entries: Record<string, unknown>[] = []

  write(payload: string): void {
    this.entries.push(JSON.parse(payload) as Record<string, unknown>)
  }
}

const errorReport = (index: number): Record<string, unknown> => ({
  kind: 'error',
  occurredAt: new Date().toISOString(),
  route: '/sign-in',
  name: 'TypeError',
  message: `failure number ${index}`,
  handled: false
})

describe('the ingest route with the default options', () => {
  let app: INestApplication
  let server: Server
  const capture = new CaptureDestination()

  beforeAll(async () => {
    @Module({
      imports: [
        BymaxLoggerModule.forRoot({
          service: { name: 'browser-ingest-ceiling-e2e', version: '1.0.0' },
          destinations: [capture]
        }),
        BymaxLoggerIngestModule.forRoot({ controller: true })
      ]
    })
    class HostModule {}

    const ref = await Test.createTestingModule({ imports: [HostModule] }).compile()
    app = ref.createNestApplication({ logger: false })
    await app.init()
    server = await listeningServer(app)
  })

  afterAll(async () => {
    await app.close()
  })

  it('logs every report of a first batch that holds the default maximum of 20', async () => {
    const reports = Array.from({ length: 20 }, (_unused, index) => errorReport(index))

    await request(server)
      .post('/client-reports')
      .send({ v: 1, release: '2.4.0', reports })
      .expect(204)
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25)
    })

    const logged = capture.entries.filter((entry) => entry['logKey'] === 'BROWSER_ERROR_REPORTED')
    expect(logged).toHaveLength(20)
  })
})
