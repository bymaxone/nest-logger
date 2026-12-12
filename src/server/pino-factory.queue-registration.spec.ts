/**
 * Pins that the factory hands each destination's stream to the health record, which is where the
 * shutdown drain reads how much that destination still holds.
 *
 * Layer: server, tests.
 */
import { applyDefaults } from './config/default-options'
import type { ILogDestination } from './interfaces/log-destination.interface'
import { DestinationHealth } from './services/destination-health.service'
import { LogContextService } from './services/log-context.service'
import { buildPinoInstance } from './__tests__/pino-factory.fixtures'

describe('the queue of a destination', () => {
  it('is readable from the health record while a write is in flight', () => {
    const health = new DestinationHealth()
    const stalled: ILogDestination = {
      name: 'stalled',
      write: () => new Promise<void>(() => undefined)
    }
    const logger = buildPinoInstance(
      applyDefaults({ service: { name: 'svc', version: '1.0.0' } }),
      new LogContextService(),
      [stalled],
      health
    )

    logger.info('held')

    expect(health.queuedSize(stalled)).toBeGreaterThan(0)
  })
})
