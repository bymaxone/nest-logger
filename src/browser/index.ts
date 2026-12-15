/**
 * The browser reporter: a few reports a page sends to the ingest controller of its own origin.
 *
 * Layer: browser, entry. It imports nothing that needs Node.
 */
export { createBrowserReporter } from './reporter'
export type {
  BrowserContractViolationInput,
  BrowserErrorContext,
  BrowserReporter,
  BrowserReporterOptions,
  BrowserWebVitalInput
} from './types'
