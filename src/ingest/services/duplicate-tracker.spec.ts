/**
 * What makes two errors the same, and for how long they are counted.
 *
 * Layer: server, tests. The ingest subpath.
 */
import type { ClientErrorReport } from '@bymax-one/nest-logger'

import { DuplicateTracker } from './duplicate-tracker'

const report = (fields: Partial<ClientErrorReport> = {}): ClientErrorReport => ({
  kind: 'error',
  occurredAt: '2026-05-04T12:00:00.000Z',
  route: '/',
  name: 'E',
  message: 'm',
  handled: false,
  ...fields
})

beforeEach(() => {
  jest.useFakeTimers({ now: 0 })
})

afterEach(() => {
  jest.useRealTimers()
})

describe('DuplicateTracker', () => {
  it('lets an error pass the allowed times in a window', () => {
    const tracker = new DuplicateTracker(10, 2)
    const excess = (): boolean => tracker.isExcess('c', '1', report())

    expect([excess(), excess(), excess()]).toEqual([false, false, true])
    jest.advanceTimersByTime(9999)
    expect(excess()).toBe(true)
    jest.advanceTimersByTime(1)
    expect(excess()).toBe(false)
  })

  it('tells errors apart by release, name, message and first stack line', () => {
    const tracker = new DuplicateTracker(10, 1)
    tracker.isExcess('c', '1', report({ stack: 'top\nrest' }))

    expect(tracker.isExcess('c', '1', report({ stack: 'top\nother' }))).toBe(true)
    expect(tracker.isExcess('c', '2', report({ stack: 'top' }))).toBe(false)
    expect(tracker.isExcess('c', '1', report({ stack: 'else' }))).toBe(false)
    expect(tracker.isExcess('c', '1', report())).toBe(false)
    expect(tracker.isExcess('c', '1', report({ stack: 'top', name: 'F' }))).toBe(false)
    expect(tracker.isExcess('c', '1', report({ stack: 'top', message: 'n' }))).toBe(false)
  })

  it('counts nothing with a window of zero', () => {
    const tracker = new DuplicateTracker(0, 1)

    expect([tracker.isExcess('c', '1', report()), tracker.isExcess('c', '1', report())]).toEqual([
      false,
      false
    ])
  })

  it.each([
    ['keeps the first error while a client has sent 32 distinct ones', 31, false],
    ['forgets the first error once a client has sent 33 distinct ones', 32, true]
  ])('%s', (_case, others, forgotten) => {
    const tracker = new DuplicateTracker(10, 1)
    tracker.isExcess('c', '1', report())
    for (let index = 0; index < others; index += 1) {
      tracker.isExcess('c', '1', report({ message: `m${index}` }))
    }

    expect(tracker.isExcess('c', '1', report())).toBe(!forgotten)
  })

  it('tells apart two stacks whose first lines differ past their first character', () => {
    const tracker = new DuplicateTracker(10, 1)
    tracker.isExcess('c', '1', report({ stack: 'Error: one\n    at a' }))

    expect(tracker.isExcess('c', '1', report({ stack: 'Error: two\n    at a' }))).toBe(false)
  })

  it('counts nothing with a window of zero', () => {
    expect(new DuplicateTracker(0, 0).isExcess('c', '1', report())).toBe(false)
  })
})
