/**
 * What the browser reporter lets leave the page: no token a page put into any text it reports,
 * whatever the length of that token and wherever a cut falls.
 *
 * Layer: shared, tests. The page is a fake; every text field the API reads is filled in one test.
 */
import { FakePage } from './__tests__/fake-page'
import { createBrowserReporter } from './reporter'
import type { BrowserReporter } from './types'

let page = new FakePage()
let reporters: BrowserReporter[] = []

beforeEach(() => {
  page = new FakePage()
  page.install()
})

afterEach(() => {
  reporters.forEach((reporter) => reporter.stop())
  reporters = []
  page.uninstall()
})

/** A token with a payload of `size` characters, so a cut at any limit below it lands inside. */
const token = (size: number): string => `eyJ${'a'.repeat(8)}.${'b'.repeat(size)}.${'c'.repeat(43)}`

/** What a token is, for a person reading the body: its header, or two dots inside one word. */
const LEAK = /eyJ|[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/

/** Everything the reporter sent, as the text of its bodies. */
async function bodyOf(reporter: BrowserReporter): Promise<string> {
  await reporter.flush()
  return page.fetch.mock.calls.map(([, init]) => init.body as string).join('\n')
}

// Every size cuts differently: inside every limit of a field, at a look-ahead, and not at all.
describe.each([40_000, 5_000, 1_500, 300, 100, 60])(
  'a token with a payload of %i characters',
  (size) => {
    const secret = token(size)

    it('does not leave in any text of an error report', async () => {
      const reporter = createBrowserReporter({
        endpoint: '/api/ingest',
        release: '1.2.3',
        getRoute: () => `/${secret}`
      })
      reporters.push(reporter)
      const fault = Object.assign(new Error(`Bearer-less ${secret} tail`), {
        name: `Name${secret}`,
        stack: `Error: ${secret}\n    at ${secret} (file.js:1:1)`
      })
      reporter.reportError(fault, { requestId: secret, traceId: secret })
      reporter.reportError(secret)
      reporter.reportError({ message: secret })
      expect(await bodyOf(reporter)).not.toMatch(LEAK)
    })

    it('does not leave in any text of a contract violation', async () => {
      const reporter = createBrowserReporter({
        endpoint: '/api/ingest',
        release: '1.2.3',
        getRoute: () => '/orders/:id'
      })
      reporters.push(reporter)
      reporter.reportContractViolation({
        method: 'GET',
        endpoint: `/${secret}`,
        problem: 'missing_field',
        pointer: `/${secret}`,
        expected: secret,
        received: secret,
        requestId: secret,
        traceId: secret
      })
      expect(await bodyOf(reporter)).not.toMatch(LEAK)
    })
  }
)
