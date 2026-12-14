/**
 * Pins what the logger counts about itself: the fields cut or replaced by reason, the writes the
 * destinations refused, and the state of the fan-out, read without sending anything.
 *
 * Layer: server/services, tests.
 */
import type { ILogDestination } from '../interfaces/log-destination.interface'
import type { TruncationReason } from '../interfaces/logger-observability.interface'
import { DestinationHealth } from './destination-health.service'

const REASONS: readonly TruncationReason[] = ['max_entry_size', 'max_string_length']
const sink = (name: string): ILogDestination => ({ name, write: () => undefined })

describe('DestinationHealth as the observability view of the logger', () => {
  describe('the fields cut or replaced', () => {
    it.each(REASONS)('starts at zero for %s', (reason) => {
      expect(new DestinationHealth().truncatedTotal(reason)).toBe(0)
    })

    it('counts each reason on its own', () => {
      const health = new DestinationHealth()

      health.recordTruncation('max_entry_size')
      health.recordTruncation('max_entry_size')
      health.recordTruncation('max_string_length')

      expect(health.truncatedTotal('max_entry_size')).toBe(2)
      expect(health.truncatedTotal('max_string_length')).toBe(1)
    })
  })

  describe('the entries the destinations dropped themselves', () => {
    const counting = (name: string, count: () => number): ILogDestination => ({
      name,
      write: () => undefined,
      droppedTotal: count
    })

    it('starts at zero, and a destination that does not report counts as zero', () => {
      const health = new DestinationHealth()
      health.markHealthy(sink('plain'), 'info')

      expect(health.destinationDroppedTotal()).toBe(0)
    })

    it('sums what every destination reports, a failed one included', () => {
      const health = new DestinationHealth()
      health.markHealthy(
        counting('a', () => 4),
        'info'
      )
      health.markHealthy(
        counting('b', () => 3),
        'info'
      )
      health.markFailed(
        counting('c', () => 2),
        'info'
      )

      expect(health.destinationDroppedTotal()).toBe(9)
    })

    it.each([
      [
        'throws',
        () => {
          throw new Error('boom')
        }
      ],
      ['is not finite', () => Number.NaN],
      ['is negative', () => -5]
    ])('counts a destination whose report %s as zero', (_name, count) => {
      const health = new DestinationHealth()
      health.markHealthy(counting('bad', count), 'info')
      health.markHealthy(
        counting('good', () => 2),
        'info'
      )

      expect(health.destinationDroppedTotal()).toBe(2)
    })
  })

  describe('a drop count that cannot be used', () => {
    // Composed at run time, so that no literal URL with credentials sits in the source.
    const thrownText = ['postgres', '://', 'user', ':', 'secret', '@host'].join('')
    let stderr: jest.SpiedFunction<typeof process.stderr.write>

    beforeEach(() => {
      stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
    })

    afterEach(() => {
      stderr.mockRestore()
    })

    const reports = (): Record<string, unknown>[] =>
      stderr.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)

    /** A health record with one destination whose count is whatever `next` holds. */
    const reporting = (): { health: DestinationHealth; next: { count: () => unknown } } => {
      const next: { count: () => unknown } = { count: () => 5 }
      const health = new DestinationHealth()
      health.markHealthy(
        { name: 'flaky', write: () => undefined, droppedTotal: () => next.count() as number },
        'info'
      )
      return { health, next }
    }

    it.each<[string, () => unknown]>([
      ['goes down', () => 3],
      [
        'throws',
        () => {
          throw new Error(thrownText)
        }
      ],
      ['is not a number', () => '9'],
      ['is NaN', () => Number.NaN],
      ['is infinite', () => Number.POSITIVE_INFINITY],
      ['is above Number.MAX_SAFE_INTEGER', () => Number.MAX_SAFE_INTEGER + 1],
      ['is negative', () => -1]
    ])('keeps the last usable value when the report %s', (_name, count) => {
      const { health, next } = reporting()
      expect(health.destinationDroppedTotal()).toBe(5)

      next.count = count

      expect(health.destinationDroppedTotal()).toBe(5)
    })

    it('goes on from a later usable value, counting nothing twice', () => {
      const { health, next } = reporting()
      health.destinationDroppedTotal()
      next.count = () => 2
      health.destinationDroppedTotal()

      next.count = () => 8

      expect(health.destinationDroppedTotal()).toBe(8)
    })

    it('uses a report of exactly Number.MAX_SAFE_INTEGER', () => {
      const { health, next } = reporting()
      next.count = () => Number.MAX_SAFE_INTEGER

      expect(health.destinationDroppedTotal()).toBe(Number.MAX_SAFE_INTEGER)
      expect(reports()).toEqual([])
    })

    it('reports it once, under a stable key, without the thrown text', () => {
      const { health, next } = reporting()
      health.destinationDroppedTotal()
      next.count = () => {
        throw new Error(thrownText)
      }

      health.destinationDroppedTotal()
      health.destinationDroppedTotal()
      next.count = () => 1
      health.destinationDroppedTotal()

      expect(reports()).toEqual([
        {
          level: 'error',
          logKey: 'LOGGER_DESTINATION_DROP_COUNT_INVALID',
          destination: 'flaky',
          err: { type: 'Error', message: 'droppedTotal() threw' },
          msg: "A log destination's drop count could not be used; its last usable value is kept"
        }
      ])
    })

    it('says so when the value is what cannot be used', () => {
      const { health, next } = reporting()
      next.count = () => Number.NaN

      health.destinationDroppedTotal()

      expect(reports()).toMatchObject([
        {
          err: {
            message: 'droppedTotal() returned a value that is not a safe count or went down'
          }
        }
      ])
    })

    it('writes nothing for a destination with no count of its own, or an unchanged one', () => {
      const { health } = reporting()
      health.markHealthy(sink('plain'), 'info')

      health.destinationDroppedTotal()
      health.destinationDroppedTotal()

      expect(reports()).toEqual([])
    })
  })

  describe('the writes the destinations refused', () => {
    it('starts at zero', () => {
      expect(new DestinationHealth().destinationErrorTotal()).toBe(0)
    })

    it('sums the refused writes of every destination', () => {
      const health = new DestinationHealth()
      const a = sink('a')
      const b = sink('b')

      health.recordWriteFailure(a, 0)
      health.recordWriteFailure(a, 1)
      health.recordWriteFailure(b, 2)

      expect(health.destinationErrorTotal()).toBe(3)
    })

    it('does not count an entry dropped for want of queue room as a refused write', () => {
      const health = new DestinationHealth()

      health.recordDrop(sink('a'), 0)

      expect(health.destinationErrorTotal()).toBe(0)
    })
  })

  describe('the delivery state', () => {
    it('is empty before any destination has finished its init', () => {
      expect(new DestinationHealth().deliveryState()).toEqual({
        destinations: 0,
        failedInit: 0,
        writeFailing: 0,
        hasHealthySink: false
      })
    })

    it('counts the healthy and the failed destinations', () => {
      const health = new DestinationHealth()
      health.markHealthy(sink('a'), 'info')
      health.markHealthy(sink('b'), 'info')
      health.markFailed(sink('c'), 'info')

      expect(health.deliveryState()).toEqual({
        destinations: 3,
        failedInit: 1,
        writeFailing: 0,
        hasHealthySink: true
      })
    })

    it('has no healthy sink when every destination failed its init', () => {
      const health = new DestinationHealth()
      health.markFailed(sink('a'), 'info')

      expect(health.deliveryState()).toMatchObject({ failedInit: 1, hasHealthySink: false })
    })

    it('counts a destination that refused a write or had an entry dropped', () => {
      const health = new DestinationHealth()
      const a = sink('a')
      const b = sink('b')
      health.markHealthy(a, 'info')
      health.markHealthy(b, 'info')

      health.recordWriteFailure(a, 0)
      health.recordDrop(b, 0)

      expect(health.deliveryState()).toMatchObject({ writeFailing: 2, hasHealthySink: true })
    })
  })
})
