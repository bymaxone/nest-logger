/**
 * Runs the cases in which the library takes a rejection nobody else reads, in the Jest process: each
 * settles without throwing, and a rejection one leaves fails the run through Jest's own report. The
 * count of what the process hears is asserted by `test/e2e/unhandled-rejection.process.e2e-spec.ts`,
 * which runs the same cases in a Node process of its own.
 *
 * Layer: server, tests. The cases live in `__tests__/unhandled-rejection.scenarios.ts`, and run in one
 * `it`, in turn, as the child process runs them.
 */
import { SCENARIOS, settle } from './__tests__/unhandled-rejection.scenarios'

describe('the cases in which the library takes a rejection nobody else reads', () => {
  /**
   * Given every case, with the stderr reports they make silenced
   * When each runs in turn and the event loop is let run after it
   * Then none of them throws
   */
  it('settle without throwing, each in turn', async () => {
    const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
    const thrown: Record<string, unknown> = {}
    try {
      for (const [name, scenario] of Object.entries(SCENARIOS)) {
        try {
          await scenario()
          await settle()
        } catch (error) {
          thrown[name] = error
        }
      }
    } finally {
      stderr.mockRestore()
    }

    expect(thrown).toEqual({})
  })
})
