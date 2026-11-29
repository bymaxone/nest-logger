/**
 * Verifies, by assertion, that shutting down an initialized PrettyDevDestination settles, so that a
 * promise which never settles fails an assertion instead of only running into the case's timeout.
 *
 * Layer: server/destinations, tests.
 */

import { PrettyDevDestination } from './pretty-dev.destination'

describe('PrettyDevDestination shutdown', () => {
  /**
   * Given a destination whose transform was initialized
   * When it is shut down and given one second
   * Then the shutdown has settled before that second is over
   */
  it('settles within a second after init', async () => {
    const destination = new PrettyDevDestination()
    await destination.onInit()
    let timer: NodeJS.Timeout | undefined
    const deadline = new Promise<string>((resolve) => {
      timer = setTimeout(resolve, 1000, 'still pending')
    })

    const outcome = await Promise.race([destination.onShutdown().then(() => 'settled'), deadline])
    clearTimeout(timer)

    expect(outcome).toBe('settled')
  })
})
