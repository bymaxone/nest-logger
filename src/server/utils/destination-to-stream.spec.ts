/**
 * Verifies destinationToStream forwards string and Buffer writes to the destination, contains rejected,
 * thrown and thenable write failures with a stderr report, and skips a destination that failed init
 * while writing the entry to stdout when no destination is healthy.
 *
 * Layer: server/utils, tests.
 */
import type { Writable } from 'node:stream'

import { RESERVED_LOG_KEYS } from '../../shared/constants/reserved-log-keys.constants'
import type { ILogDestination } from '../interfaces/log-destination.interface'

import { DestinationHealth } from '../services/destination-health.service'

import { destinationToStream as destinationToStreamWithHealth } from './destination-to-stream'

/**
 * `destinationToStream` with an empty health record — nothing marked failed, so
 * every destination is treated as live. The health-aware branches pass their own
 * record explicitly.
 */
function destinationToStream(
  destination: ILogDestination,
  health: DestinationHealth = new DestinationHealth()
): Writable {
  return destinationToStreamWithHealth(destination, health)
}

/**
 * The one warning Node writes to stderr, once per process, when Jest's ESM loader first uses VM modules.
 * It reaches a `process.stderr.write` spy only when the test that installed the spy is the first test a
 * worker runs, which depends on how Jest schedules files. The pattern is anchored on both ends so that
 * nothing else, including another `ExperimentalWarning` or this text with extra lines, is ever dropped.
 */
const NODE_VM_MODULES_WARNING =
  /^\(node:\d+\) ExperimentalWarning: VM Modules is an experimental feature and might change at any time\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\n?$/

/** Every recorded `stderr.write` call except the one Node warning above; all other calls are returned as they are. */
function withoutNodeVmModulesWarning(
  calls: readonly (readonly unknown[])[]
): (readonly unknown[])[] {
  return calls.filter(
    ([chunk]) => !(typeof chunk === 'string' && NODE_VM_MODULES_WARNING.test(chunk))
  )
}

/** Write a single chunk and resolve/reject once the stream signals completion. */
function writeOnce(stream: Writable, chunk: string | Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.once('error', reject)
    stream.write(chunk, (err) => (err ? reject(err) : resolve()))
  })
}

/**
 * A thenable that is NOT `instanceof Promise` — what a worker boundary or a hand-rolled deferred
 * returns — and whose `then` calls the rejection handler from a timer, with `cause`. `heard` records
 * what that handler did when called, and stays empty when `then` was never called: a test reads it
 * after waiting, so a handler that is missing or that throws fails an assertion instead of throwing
 * inside a timer after the case has ended, and a `then` never called fails at once rather than hang.
 */
function rejectingThenable(cause: Error): {
  thenable: PromiseLike<void>
  heard: { handled?: boolean; thrown?: unknown }
} {
  const heard: { handled?: boolean; thrown?: unknown } = {}
  const thenable: PromiseLike<void> = {
    // `then` is typed the way `PromiseLike` declares it, so no cast is needed. The returned promise
    // never settles — `Promise.resolve` ignores it, and nothing here awaits it.
    then: <TResult1 = void, TResult2 = never>(
      _onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ): PromiseLike<TResult1 | TResult2> => {
      setTimeout(() => {
        heard.handled = typeof onrejected === 'function'
        try {
          void onrejected?.(cause)
        } catch (thrown) {
          heard.thrown = thrown
        }
      }, 1)
      return new Promise<TResult1 | TResult2>(() => undefined)
    }
  }
  return { thenable, heard }
}

describe('destinationToStream', () => {
  let stderrSpy: jest.SpyInstance

  beforeEach(() => {
    // Write failures are reported to stderr (the safe sink) — capture + silence it.
    stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
  })

  afterEach(() => {
    stderrSpy.mockRestore()
  })

  /*
   * A synchronous string write must reach the destination unchanged and complete
   * without error — the hot path for stdout-style destinations.
   */
  it('forwards a synchronous string write to the destination', async () => {
    const destination: ILogDestination = { name: 'sync', write: jest.fn() }
    const stream = destinationToStream(destination)

    await writeOnce(stream, 'entry\n')

    expect(destination.write).toHaveBeenCalledWith('entry\n')
    expect(withoutNodeVmModulesWarning(stderrSpy.mock.calls)).toEqual([])
  })

  /*
   * Given a string that UTF-8 cannot carry, here a lone surrogate
   * When it is written to the stream
   * Then the destination receives that same string, so the stream does not encode and decode it
   */
  it('hands a string chunk to the destination as it was written', async () => {
    const destination: ILogDestination = { name: 'lone', write: jest.fn() }
    const stream = destinationToStream(destination)

    await writeOnce(stream, 'a\ud800b\n')

    expect(destination.write).toHaveBeenCalledWith('a\ud800b\n')
  })

  /*
   * Buffer chunks (the default when Pino writes binary) must be decoded as UTF-8
   * before reaching the destination — UTF-8 is the wire format Pino emits.
   */
  it('decodes a Buffer chunk as UTF-8', async () => {
    const destination: ILogDestination = { name: 'buf', write: jest.fn() }
    const stream = destinationToStream(destination)

    await writeOnce(stream, Buffer.from('buffered\n', 'utf-8'))

    expect(destination.write).toHaveBeenCalledWith('buffered\n')
  })

  /*
   * An async destination (returns a Promise) must be awaited before the stream
   * callback fires, so back-pressure is respected.
   */
  it('awaits an async destination write', async () => {
    const writeMock = jest.fn().mockResolvedValue(undefined)
    const stream = destinationToStream({ name: 'async', write: writeMock })

    await writeOnce(stream, 'async-entry\n')

    expect(writeMock).toHaveBeenCalledWith('async-entry\n')
  })

  /*
   * A rejected async write must be CONTAINED (fail-soft): the stream completes
   * WITHOUT error (never a crashing 'error' event) and the failure is reported
   * once to stderr as a structured LOGGER_DESTINATION_WRITE_FAILED line naming
   * the destination, the Error type, and the message.
   */
  it('contains a rejected async write and reports it to stderr', async () => {
    const stream = destinationToStream({
      name: 'async-fail',
      write: jest.fn().mockRejectedValue(new Error('async-boom'))
    })

    await expect(writeOnce(stream, 'x\n')).resolves.toBeUndefined()

    const line = stderrSpy.mock.calls[0]?.[0] as string
    expect(line).toContain(RESERVED_LOG_KEYS.LOGGER_DESTINATION_WRITE_FAILED)
    expect(line).toContain('async-fail')
    expect(line).toContain('"type":"Error"')
    expect(line).toContain('async-boom')
    expect(line).toContain('"level":"error"')
    expect(line).toContain('failed to write')
    expect(line.endsWith('\n')).toBe(true)
  })

  /*
   * A non-Error async rejection must also be contained, with the value coerced
   * via String() and tagged UnknownError — covers the non-Error reportWriteFailure arm.
   */
  it('contains a non-Error async rejection', async () => {
    const stream = destinationToStream({
      name: 'async-weird',
      write: jest.fn().mockRejectedValue('string-rejection')
    })

    await expect(writeOnce(stream, 'x\n')).resolves.toBeUndefined()

    const line = stderrSpy.mock.calls[0]?.[0] as string
    expect(line).toContain('"type":"UnknownError"')
    expect(line).toContain('string-rejection')
  })

  /*
   * A synchronous throw inside write must be caught and contained — reported to
   * stderr, never crashing the Pino producer.
   */
  it('contains a synchronous throw and reports it to stderr', async () => {
    const stream = destinationToStream({
      name: 'sync-fail',
      write: jest.fn(() => {
        throw new Error('sync-boom')
      })
    })

    await expect(writeOnce(stream, 'x\n')).resolves.toBeUndefined()

    const line = stderrSpy.mock.calls[0]?.[0] as string
    expect(line).toContain('sync-fail')
    expect(line).toContain('sync-boom')
  })

  /*
   * A non-Error synchronous throw must also be contained and stringified.
   */
  it('contains a non-Error synchronous throw', async () => {
    const stream = destinationToStream({
      name: 'sync-weird',
      write: jest.fn(() => {
        throw 'string-throw'
      })
    })

    await expect(writeOnce(stream, 'x\n')).resolves.toBeUndefined()

    expect(stderrSpy.mock.calls[0]?.[0]).toContain('string-throw')
  })

  /*
   * The safe sink itself can fail: if process.stderr.write throws (e.g. EPIPE on
   * a closed pipe), the failure report must be swallowed so the fail-soft
   * contract is absolute — a broken stderr must NOT turn a dropped log into a
   * host crash. The stream still completes without error. Covers the stderr
   * try/catch in reportWriteFailure.
   */
  it('swallows a throwing stderr so a write failure still cannot crash the host', async () => {
    stderrSpy.mockImplementation(() => {
      throw new Error('EPIPE')
    })
    const stream = destinationToStream({
      name: 'sink-and-stderr-fail',
      write: jest.fn(() => {
        throw new Error('sink-boom')
      })
    })

    await expect(writeOnce(stream, 'x\n')).resolves.toBeUndefined()
    expect(stderrSpy).toHaveBeenCalled()
  })

  /*
   * REGRESSION — the destination's own `name` is read inside the reporter, not at
   * the call site. `readonly name: string` does not stop a consumer implementing
   * it as a getter, and the call site here sits inside the catch and the rejection
   * handler: a throw there skips `callback()`, so the contained failure becomes an
   * unhandled rejection or a stream error — the very outcome this path prevents.
   *
   * Asserted on the callback completing AND on a report naming the sink as
   * `unknown`, because "did not throw" alone would pass on a silent no-op.
   */
  it('contains a write failure even when the destination name cannot be read', async () => {
    const destination: ILogDestination = {
      get name(): string {
        throw new Error('name getter exploded')
      },
      write: jest.fn().mockRejectedValue(new Error('write-boom'))
    }
    const health = new DestinationHealth()
    health.markHealthy(destination, 'info')
    const stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
    const stream = destinationToStream(destination, health)

    await expect(writeOnce(stream, 'entry\n')).resolves.toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 10))

    const report: unknown = JSON.parse(stderrSpy.mock.calls[0]?.[0] as string)
    expect(report).toMatchObject({
      logKey: RESERVED_LOG_KEYS.LOGGER_DESTINATION_WRITE_FAILED,
      destination: 'unknown',
      err: { type: 'Error', message: 'write-boom' }
    })
    stderrSpy.mockRestore()
  })

  describe('a write that returns a thenable rather than a Promise', () => {
    /*
     * REGRESSION — `instanceof Promise` is realm-local and answers `false` for a
     * promise built in another realm (worker, vm context) and for any
     * structurally valid thenable. Both were measured. Such a write took the
     * SYNCHRONOUS path: the callback fired immediately, a later rejection escaped
     * as an unhandled rejection instead of being reported, and the write was
     * never counted as pending — so readiness could tell a buffering sink to
     * discard its only copy of an entry that was about to fail. Losing an entry
     * is the one outcome this library does not accept.
     *
     * This repo already learned the realm-local lesson from `instanceof Error`,
     * which is why `isErrorLike` exists; the same mistake sat one file away.
     */
    it('contains a rejection from a non-Promise thenable', async () => {
      const { thenable, heard } = rejectingThenable(new Error('async write failed'))
      const destination: ILogDestination = {
        name: 'thenable',
        // A valid thenable that is NOT `instanceof Promise` — what a worker
        // boundary or a hand-rolled deferred returns. No cast: the contract is
        // `void | PromiseLike<void>`, so this is exactly what it permits.
        write: (): PromiseLike<void> => thenable
      }
      const health = new DestinationHealth()
      health.markHealthy(destination, 'info')
      const stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
      const stream = destinationToStream(destination, health)

      await expect(writeOnce(stream, 'entry\n')).resolves.toBeUndefined()
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(heard).toEqual({ handled: true })

      // Reported rather than escaping as an unhandled rejection — asserted by
      // PARSING the emitted NDJSON, not by matching a substring of it. A substring
      // check passes on any line that happens to quote the cause, including one
      // emitted under the wrong key or at the wrong level; the report is a contract
      // and the whole record is what consumers parse.
      const report: unknown = JSON.parse(stderrSpy.mock.calls[0]?.[0] as string)
      expect(report).toMatchObject({
        level: 'error',
        logKey: RESERVED_LOG_KEYS.LOGGER_DESTINATION_WRITE_FAILED,
        destination: 'thenable',
        err: { type: 'Error', message: 'async write failed' }
      })
      stderrSpy.mockRestore()
    })

    /*
     * And it must be counted as in flight while it is, so readiness cannot claim
     * delivery from a sink whose write has not settled — the reason the pending
     * counter exists at all.
     */
    it('counts a thenable write as pending until it settles', async () => {
      let settle: (() => void) | undefined
      const destination: ILogDestination = {
        name: 'thenable',
        write: (): PromiseLike<void> => ({
          then: <TResult1 = void, TResult2 = never>(
            onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null
          ): PromiseLike<TResult1 | TResult2> => {
            settle = (): void => void onfulfilled?.()
            return new Promise<TResult1 | TResult2>(() => undefined)
          }
        })
      }
      const asker: ILogDestination = { name: 'asker', write: jest.fn() }
      const health = new DestinationHealth()
      health.markHealthy(destination, 'info')
      const stream = destinationToStream(destination, health)

      stream.write('entry\n')
      await new Promise((resolve) => setImmediate(resolve))

      expect(health.deliveredByHealthySink(asker, 'info')).toBe(false)

      settle?.()
      await new Promise((resolve) => setImmediate(resolve))

      expect(health.deliveredByHealthySink(asker, 'info')).toBe(true)
    })
  })

  describe('init health', () => {
    let stdoutSpy: jest.SpyInstance

    beforeEach(() => {
      stdoutSpy = jest.spyOn(process.stdout, 'write').mockReturnValue(true)
    })

    afterEach(() => {
      stdoutSpy.mockRestore()
    })

    /*
     * A destination that failed onInit never became a live sink, so it must not be
     * written to — its write() may assume resources that were never acquired. The
     * multistream is wired before any onInit runs, so this check is the only place
     * the exclusion can happen.
     */
    it('does not write to a destination that failed onInit', async () => {
      const destination: ILogDestination = { name: 'failed', write: jest.fn() }
      const health = new DestinationHealth()
      health.markHealthy({ name: 'other', write: jest.fn() }, 'info') // a healthy sink elsewhere
      health.markFailed(destination, 'info')
      const stream = destinationToStream(destination, health)

      await writeOnce(stream, 'entry\n')

      expect(destination.write).not.toHaveBeenCalled()
      expect(stdoutSpy).not.toHaveBeenCalled()
    })

    /*
     * REGRESSION — the defect this whole mechanism exists for. With `destinations`
     * replacing the default stdout sink, a sole destination that fails onInit left
     * the application booting, running, exiting 0 and writing NOTHING anywhere.
     * When nothing initialized, the elected rescuer must emit the raw NDJSON.
     */
    it('rescues the entry to stdout when no destination initialized', async () => {
      const destination: ILogDestination = { name: 'only', write: jest.fn() }
      const health = new DestinationHealth()
      health.markFailed(destination, 'info')
      const stream = destinationToStream(destination, health)

      await writeOnce(stream, '{"level":"info"}\n')

      expect(stdoutSpy).toHaveBeenCalledWith('{"level":"info"}\n')
      expect(destination.write).not.toHaveBeenCalled()
    })

    /*
     * Exactly one failed destination rescues an entry, so N failed sinks produce
     * one line rather than N duplicates of the same entry.
     */
    it('rescues an entry once when several destinations failed', async () => {
      const first: ILogDestination = { name: 'first', write: jest.fn() }
      const second: ILogDestination = { name: 'second', write: jest.fn() }
      const health = new DestinationHealth()
      health.markFailed(first, 'info')
      health.markFailed(second, 'info')

      await writeOnce(destinationToStream(first, health), 'entry\n')
      await writeOnce(destinationToStream(second, health), 'entry\n')

      expect(stdoutSpy).toHaveBeenCalledTimes(1)
    })

    /*
     * The rescue must not become the crash it exists to prevent: stdout can be a
     * closed pipe (`node app | head`), and EPIPE there must be swallowed.
     */
    it('survives stdout itself failing during a rescue', async () => {
      stdoutSpy.mockImplementation(() => {
        throw new Error('EPIPE')
      })
      const destination: ILogDestination = { name: 'only', write: jest.fn() }
      const health = new DestinationHealth()
      health.markFailed(destination, 'info')
      const stream = destinationToStream(destination, health)

      await expect(writeOnce(stream, 'entry\n')).resolves.toBeUndefined()
    })
  })
})

describe('withoutNodeVmModulesWarning', () => {
  const warning =
    '(node:4242) ExperimentalWarning: VM Modules is an experimental feature and might change at any time\n' +
    '(Use `node --trace-warnings ...` to show where the warning was created)\n'

  /* The exact Node warning, with or without its trailing newline, is the only thing removed. */
  it('drops the exact VM Modules warning and keeps nothing else out of an otherwise empty record', () => {
    expect(withoutNodeVmModulesWarning([[warning]])).toEqual([])
    expect(withoutNodeVmModulesWarning([[warning.trimEnd()]])).toEqual([])
  })

  /* The same text with one more line is a different write and must stay visible. */
  it('keeps the warning text when one more line follows it', () => {
    expect(withoutNodeVmModulesWarning([[`${warning}extra line\n`]])).toEqual([
      [`${warning}extra line\n`]
    ])
  })

  /* Another experimental warning is not this one. */
  it('keeps a different ExperimentalWarning', () => {
    const other = '(node:4242) ExperimentalWarning: Type Stripping is an experimental feature\n'

    expect(withoutNodeVmModulesWarning([[other]])).toEqual([[other]])
  })

  /* A library report, a plain-text write and a non-string chunk all stay, in order, around the dropped warning. */
  it('keeps library writes, plain text and non-string chunks in order', () => {
    const calls = [
      ['{"code":"LOGGER_DESTINATION_WRITE_FAILED"}\n'],
      [warning],
      ['plain text\n'],
      [Buffer.from('x')],
      []
    ]

    expect(withoutNodeVmModulesWarning(calls)).toEqual([calls[0], calls[2], calls[3], calls[4]])
  })
})
