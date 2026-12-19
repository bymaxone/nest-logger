/**
 * Child process of `sigterm-shutdown.e2e-spec.ts`: logs a burst, then receives the SIGTERM an
 * orchestrator sends, with Nest's shutdown hooks enabled. Nest closes the application and then
 * raises the signal again, which ends the process.
 */
import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'

import { BymaxLoggerModule, PinoLoggerService } from '../../../src/server'

const lines = Number(process.env['LINES'] ?? '20000')

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(
    BymaxLoggerModule.forRoot({
      service: { name: 'sigterm-shutdown', version: '0.0.0' },
      // The drain is bounded by `shutdown.drainTimeoutMs` (5000 ms by default) and gives up, naming
      // what it held, when the reader has not taken it by then. The parent reads slowly on purpose
      // and a loaded machine slows it further, so the budget is wider than the slowest reader.
      shutdown: { timeoutMs: 60_000, drainTimeoutMs: 55_000 }
    }),
    { logger: false }
  )
  app.enableShutdownHooks()
  const logger = app.get(PinoLoggerService)
  for (let i = 0; i < lines; i += 1)
    logger.info('SIGTERM_LINE', `line ${String(i)} ${'x'.repeat(120)}`, 'u', { i })
  process.kill(process.pid, 'SIGTERM')
}

void main()
