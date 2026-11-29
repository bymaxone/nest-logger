/**
 * An `Error` whose `stack` is not text, written by the built logger: the record keeps the rest of the
 * error and no `stack`.
 *
 * Layer: server, tests.
 */
import { createCapture } from './__tests__/pino-factory.fixtures'
import { applyDefaults } from './config/default-options'
import { buildPinoInstance } from './pino-factory'
import { DestinationHealth } from './services/destination-health.service'
import { LogContextService } from './services/log-context.service'

/** The entry written for `fields` passed to one error call. */
function written(fields: Record<string, unknown>): Record<string, unknown> {
  const capture = createCapture()
  const logger = buildPinoInstance(
    applyDefaults({ service: { name: 'app', version: '1.0.0' } }),
    new LogContextService(),
    [capture.destination],
    new DestinationHealth()
  )
  logger.error(fields, 'failed')
  return capture.entries()[0] as Record<string, unknown>
}

/** An error whose own `stack` holds `stack`. */
function holding(stack: unknown, enumerable: boolean): Error {
  return Object.defineProperty(new Error('inner'), 'stack', {
    value: stack,
    enumerable,
    writable: true,
    configurable: true
  })
}

describe('an Error whose stack is not text', () => {
  it.each([
    ['a number', 42],
    ['an object', { at: 'somewhere' }],
    ['null', null]
  ])('keeps the head of a cause whose stack is %s', (_label, stack) => {
    const entry = written({ err: new Error('outer', { cause: holding(stack, false) }) })

    expect((entry.err as { cause: unknown }).cause).toStrictEqual({
      name: 'Error',
      message: 'inner'
    })
  })

  it.each([
    ['a number', 42],
    ['an object', { at: 'somewhere' }],
    ['null', null]
  ])('keeps the head of an err whose enumerable own stack is %s', (_label, stack) => {
    const entry = written({ err: holding(stack, true) })

    expect(entry.err).toStrictEqual({ type: 'Error', message: 'inner' })
  })

  it('keeps the head of the logged error and of an aggregate member', () => {
    const own = written({ err: holding(42, false) })
    const aggregated = written({ err: new AggregateError([holding(42, false)], 'all failed') })

    expect(own.err).toStrictEqual({ type: 'Error', message: 'inner' })
    expect((aggregated.err as { errors: unknown }).errors).toStrictEqual([
      { name: 'Error', message: 'inner' }
    ])
  })
})
