/**
 * Covers writeStdoutSafely and writeStderrSafely: the payload reaches stdout and stderr, a
 * synchronous throw from stdout is swallowed, and an error listener is attached to stdout on first
 * use, once, and swallows the error it receives.
 * Layer: server/utils, tests.
 */
import { writeStderrSafely, writeStdoutSafely } from './safe-stdio.util'

describe('safe stdio', () => {
  // Listeners added by a case are removed after it, restoring the exact baseline.
  //
  // An earlier version of this file left them attached on purpose, and documented
  // why: cleaning up had once broken the guarantee under test, because the module
  // remembered which streams it had guarded and a removed listener left it
  // believing it was still protected. That rationale is now stale — the same pull
  // request made `ensureGuarded` inspect the stream's ACTUAL listener list, which
  // is what makes reattachment self-healing and cleanup safe.
  //
  // Leaving them was not free: every `isolateModulesAsync` load creates a DISTINCT
  // handler, so the file accumulated one per case on the shared `process.stdout`,
  // where they outlive this suite. A later spec asserting that an unhandled stream
  // error propagates would be silently satisfied by a handler this file forgot.
  let stdoutBaseline: unknown[]
  let stderrBaseline: unknown[]

  beforeEach(() => {
    stdoutBaseline = process.stdout.listeners('error')
    stderrBaseline = process.stderr.listeners('error')
  })

  afterEach(() => {
    jest.restoreAllMocks()
    for (const [stream, baseline] of [
      [process.stdout, stdoutBaseline],
      [process.stderr, stderrBaseline]
    ] as const) {
      for (const listener of stream.listeners('error')) {
        if (!baseline.includes(listener)) {
          stream.removeListener('error', listener as (...args: unknown[]) => void)
        }
      }
      // Asserted, not assumed. Without this the removal could be deleted or stop
      // matching the installed handler and every case would still pass: the next
      // `beforeEach` absorbs the leak into its own baseline, so the leak is never
      // observed by anything. Same shape the pretty-destination suite uses.
      expect(stream.listeners('error')).toEqual(baseline)
    }
  })

  /*
   * The ordinary path: the payload reaches the stream unchanged. A guard that
   * quietly swallowed real output would be worse than the crash it prevents.
   */
  it('writes the payload through to stdout', () => {
    const spy = jest.spyOn(process.stdout, 'write').mockReturnValue(true)

    writeStdoutSafely('entry\n')

    expect(spy).toHaveBeenCalledWith('entry\n')
  })

  /*
   * Same for stderr, which carries the destination failure reports.
   */
  it('writes the payload through to stderr', () => {
    const spy = jest.spyOn(process.stderr, 'write').mockReturnValue(true)

    writeStderrSafely('report\n')

    expect(spy).toHaveBeenCalledWith('report\n')
  })

  /*
   * The SYNCHRONOUS half: a destroyed stream can throw from write() itself, and
   * that must not escape. This is the half a try/catch already covered — it is
   * asserted so a refactor cannot drop it while fixing the async half.
   */
  it('swallows a synchronous throw from the stream', () => {
    jest.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw new Error('EPIPE')
    })

    expect(() => writeStdoutSafely('entry\n')).not.toThrow()
  })

  /*
   * REGRESSION — the ASYNCHRONOUS half, which is the whole reason this module
   * exists. A closed pipe reports EPIPE through the stream's 'error' event AFTER
   * write() has returned, so a try/catch never sees it and Node turns the emit
   * into an uncaught exception (measured: 0 default listeners, no sync throw,
   * process exits).
   *
   * Asserted by COUNTING the listener this module attaches, not by emitting and
   * checking nothing throws. The first version did the latter and proved nothing:
   * any ambient 'error' listener on the shared `process.stdout` — from jest, or
   * from a spec that ran earlier — makes `emit` harmless regardless of whether
   * this module attached anything. Mutation testing caught it: removing the
   * installation entirely left that test green.
   *
   * `isolateModules` gives a fresh module registry, so the module's own
   * "already guarded" memory is empty and the install path must run.
   */
  it('attaches an error listener to stdout on first use', async () => {
    jest.spyOn(process.stdout, 'write').mockReturnValue(true)
    const before = process.stdout.listenerCount('error')

    await jest.isolateModulesAsync(async () => {
      const fresh = await import('./safe-stdio.util')
      fresh.writeStdoutSafely('entry\n')
    })

    expect(process.stdout.listenerCount('error')).toBe(before + 1)
  })

  /*
   * The handler must SWALLOW the error, not merely exist. `emit('error')` on an
   * EventEmitter with no listener re-throws — which is exactly how EPIPE reaches
   * Node's uncaught-exception path and kills the process.
   *
   * Any ambient listener on the shared `process.stdout` would make the emit
   * harmless whatever this module did, which is how an earlier version of this
   * case passed while the installation was mutated away. So the case first
   * proves, in a fresh registry, that this module added the listener the emit
   * reaches, and only then emits.
   */
  it('swallows the error the handler receives', async () => {
    jest.spyOn(process.stdout, 'write').mockReturnValue(true)
    const before = process.stdout.listenerCount('error')

    await jest.isolateModulesAsync(async () => {
      const fresh = await import('./safe-stdio.util')
      fresh.writeStdoutSafely('entry\n')
    })

    expect(process.stdout.listenerCount('error')).toBe(before + 1)
    expect(() => process.stdout.emit('error', new Error('EPIPE'))).not.toThrow()
  })

  /*
   * The handler is installed once per stream. Attaching one per write would trip
   * Node's max-listeners warning on a sustained outage — precisely when the
   * library is writing to a broken stream most often.
   */
  it('attaches it only once, however many writes follow', async () => {
    jest.spyOn(process.stdout, 'write').mockReturnValue(true)
    const before = process.stdout.listenerCount('error')

    await jest.isolateModulesAsync(async () => {
      const fresh = await import('./safe-stdio.util')
      fresh.writeStdoutSafely('a\n')
      fresh.writeStdoutSafely('b\n')
      fresh.writeStdoutSafely('c\n')
    })

    expect(process.stdout.listenerCount('error')).toBe(before + 1)
  })
})
