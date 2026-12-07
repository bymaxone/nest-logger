/**
 * E2E: no line the logger hands a destination carries DEL, a C1 control, U+2028 or U+2029 raw,
 * wherever the character came from, and the line still parses to the text as it was given.
 * JSON leaves these characters as they are, and a viewer can break a line or drive a terminal
 * on them. The requests go over real HTTP, with the logger module alone and with `applyAccessLog`.
 *
 * Layer: e2e, server (`BymaxLoggerModule`, the Pino factory).
 */
import { Body, Controller, Module, Post } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import {
  applyAccessLog,
  BymaxLoggerModule,
  PinoLoggerService,
  type ILogDestination
} from '@bymax-one/nest-logger'
import request from 'supertest'

import { listeningServer } from './support/listening-server'

/** Built from code units, so that this file holds none of the characters itself. */
const RAW = String.fromCharCode(0x7f, 0x80, 0x85, 0x9b, 0x9f, 0x2028, 0x2029)
const FORBIDDEN = new RegExp(`[${RAW}]`)

/** A sink that keeps every payload it is given. */
class Collector implements ILogDestination {
  readonly name = 'collector'
  readonly payloads: string[] = []

  write(payload: string): void {
    this.payloads.push(payload)
  }
}

const collector = new Collector()

@Controller('probe')
class ProbeController {
  constructor(private readonly logger: PinoLoggerService) {}

  @Post()
  probe(@Body() body: { text: string }): void {
    const { text } = body
    const nested = { list: [{ [`key${text}`]: text }] }
    this.logger.info('PROBE_FIELDS', 'fields', undefined, { [`key${text}`]: text, nested })
    this.logger.child({ bound: text }).info('PROBE_CHILD', 'child')
    this.logger
      .getRawLogger()
      .child({ rawBound: text })
      .info({ [`key${text}`]: text }, 'PROBE_RAW')
  }
}

@Module({
  imports: [
    BymaxLoggerModule.forRoot({
      service: { name: `base${RAW}`, version: '0.0.0' },
      destinations: [collector]
    })
  ],
  controllers: [ProbeController]
})
class ProbeModule {}

describe.each([
  ['the logger module alone', false],
  ['applyAccessLog', true]
])('characters JSON leaves raw, with %s', (_wiring, hasAccessLog) => {
  let lines: string[] = []
  const entryOf = (name: string): Record<string, unknown> => {
    const line = lines.find((candidate) => candidate.includes(name))
    return JSON.parse(line ?? '{}') as Record<string, unknown>
  }

  beforeAll(async () => {
    collector.payloads.length = 0
    const app = await NestFactory.create(ProbeModule, { logger: false })
    if (hasAccessLog) applyAccessLog(app)
    const server = await listeningServer(app)
    await request(server).post('/probe').send({ text: RAW }).expect(201)
    await app.close()
    lines = [...collector.payloads]
  })

  it('writes none of them raw in any line', () => {
    expect(lines.length).toBeGreaterThanOrEqual(3)
    expect(lines.filter((line) => FORBIDDEN.test(line))).toStrictEqual([])
  })

  it('keeps keys, values and nested fields as given once the line is parsed', () => {
    expect(entryOf('PROBE_FIELDS')).toMatchObject({
      [`key${RAW}`]: RAW,
      nested: { list: [{ [`key${RAW}`]: RAW }] }
    })
  })

  it('keeps bindings and the base fields as given once the line is parsed', () => {
    expect(entryOf('PROBE_CHILD')).toMatchObject({ bound: RAW, service: { name: `base${RAW}` } })
    expect(entryOf('PROBE_RAW')).toMatchObject({ rawBound: RAW, [`key${RAW}`]: RAW })
  })
})
