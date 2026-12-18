/**
 * The browser reporter.
 *
 * Layer: browser. It reads `fetch`, `navigator`, `document`, the timers and `Math.random` from the
 * page and takes nothing as an option. It never throws after it is created and never reports its own
 * failures, so a failing endpoint cannot make a page noisier than it was.
 */
import type { ClientReportKind } from '@bymax-one/nest-logger/shared'

import { contractReport, errorReport, routeOf, vitalReport } from './build'
import type { Base, Report } from './build'
import { Sender } from './sender'
import type { BrowserReporter, BrowserReporterOptions } from './types'

const NAME = /^[\w.+-]{1,64}$/

/** The page itself, which takes the listeners that have no element of their own. */
const WINDOW: EventTarget = globalThis

type Listen = (target: EventTarget, type: string, handler: (event: never) => void) => () => void

/** The longest delay a timer keeps; past it the timer fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

/** Refuses a limit of the queue that is not a positive safe integer, and names it. */
function checkLimits({ maxQueue, maxBatch, maxBodyBytes }: BrowserReporterOptions): void {
  const limits = [
    ['maxQueue', maxQueue],
    ['maxBatch', maxBatch],
    ['maxBodyBytes', maxBodyBytes]
  ] as const
  for (const [name, value] of limits) {
    if (value !== undefined && !(Number.isSafeInteger(value) && value > 0)) {
      throw new TypeError(`createBrowserReporter: invalid ${name}`)
    }
  }
}

/** The batch up to its first report, after the options that go in it are checked. */
function headOf(options: BrowserReporterOptions): string {
  const { endpoint, release, app, flushIntervalMs } = options
  checkLimits(options)
  if (flushIntervalMs !== undefined && !(flushIntervalMs > 0 && flushIntervalMs <= MAX_TIMER_MS)) {
    throw new TypeError('createBrowserReporter: invalid flushIntervalMs')
  }
  if (
    !/^\/(?![/\\])\S*$/.test(endpoint) ||
    !NAME.test(release) ||
    (app !== undefined && !NAME.test(app))
  ) {
    throw new TypeError('createBrowserReporter: invalid endpoint, release or app')
  }
  return `${JSON.stringify({ v: 1, release, app }).slice(0, -1)},"reports":[`
}

/** Listens for what the page does not catch, and answers the function that stops it. */
function capture(listen: Listen, report: BrowserReporter['reportError']): () => void {
  const stopError = listen(WINDOW, 'error', (event: ErrorEvent) =>
    report(event.error ?? event.message, { handled: false })
  )
  const stopRejection = listen(WINDOW, 'unhandledrejection', (event: PromiseRejectionEvent) =>
    report(event.reason, { handled: false })
  )
  return () => {
    stopError()
    stopRejection()
  }
}

/**
 * Creates the reporter and starts listening for the page being hidden.
 *
 * @param options - The endpoint, the release and the route.
 * @returns The reporter.
 * @throws {TypeError} When `endpoint`, `release` or `app` is not what its rule says, when
 *   `flushIntervalMs` is not a number from above 0 to 2147483647, or when `maxQueue`, `maxBatch`
 *   or `maxBodyBytes` is not a positive safe integer.
 */
export function createBrowserReporter(options: BrowserReporterOptions): BrowserReporter {
  const { endpoint, getRoute, sampleRates } = options
  const sender = new Sender(endpoint, headOf(options), {
    maxQueue: options.maxQueue ?? 50,
    maxBatch: options.maxBatch ?? 20,
    maxBytes: options.maxBodyBytes ?? 60_000,
    interval: options.flushIntervalMs ?? 5000
  })
  const stops: (() => void)[] = []
  const listen: Listen = (target, type, handler) => {
    target.addEventListener(type, handler as EventListener)
    const remove = (): void => target.removeEventListener(type, handler as EventListener)
    stops.push(remove)
    return remove
  }
  /** Builds and queues a report. A builder that throws, or answers nothing, reports nothing. */
  const add = (kind: ClientReportKind, build: (base: Base) => Report | undefined): void => {
    try {
      if (Math.random() >= (sampleRates?.[kind] ?? 1)) return
      const report = build({ occurredAt: new Date().toISOString(), route: routeOf(getRoute) })
      if (report !== undefined) sender.push(JSON.stringify(report))
    } catch {
      /* a report that cannot be built is not reported */
    }
  }
  if (typeof document !== 'undefined') {
    listen(
      document,
      'visibilitychange',
      () => document.visibilityState === 'hidden' && sender.hide()
    )
    listen(WINDOW, 'pagehide', () => sender.hide())
  }
  const reportError: BrowserReporter['reportError'] = (error, context) =>
    add('error', (base) => errorReport(error, context, base))
  return {
    reportError,
    reportContractViolation: (input) =>
      add('contract_violation', (base) => contractReport(input, base)),
    reportWebVital: (input) => add('web_vital', (base) => vitalReport(input, base)),
    captureGlobalErrors: () => capture(listen, reportError),
    flush: () => sender.flush(),
    stop: (): void => {
      sender.stop()
      stops.forEach((remove) => remove())
    }
  }
}
