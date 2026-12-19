/**
 * `ILogDestination` that ships serialized entries to Grafana Loki's push API.
 *
 * Layer: loki — an additive sink, composed with `DefaultStdoutDestination` rather than replacing it.
 * Labels are low cardinality by construction: service, deployment and level. Everything else stays in
 * the line. A failing send never throws and never logs through the logger that feeds it.
 */
import { LOG_LEVEL_PRIORITY } from '../server/constants/log-levels.constants'
import type { ILogDestination } from '../server/interfaces/log-destination.interface'
import { awaitOutcome, IntrinsicPromise, tag } from '../server/utils/native-promise.util'
import { writeStdoutSafely } from '../server/utils/safe-stdio.util'
import { trimTrailingSlashes } from '../server/utils/trim-trailing-slashes.util'
import {
  LOKI_DEPLOYMENT_LABEL,
  LOKI_LEVEL_LABEL,
  LOKI_LEVEL_UNKNOWN,
  LOKI_LEVEL_UNPARSED,
  LOKI_SERVICE_LABEL
} from '../shared/constants/loki-labels.constants'
import type { LogLevel } from '../shared/types/log-level.type'

/** The request {@link LokiDestination} makes, and the part of the answer it reads. */
export type LokiFetch = (
  url: string,
  init: {
    method: 'POST'
    headers: Record<string, string>
    body: string
    redirect: 'manual'
    signal: AbortSignal
  }
) => Promise<{ ok: boolean; status: number; body?: { cancel: () => Promise<void> } | null }>

/** True for what `fetch` cannot send in a header value: a control character but the tab, or above U+00FF. */
function isUnsendable(char: string): boolean {
  const code = char.charCodeAt(0)
  return (code < 0x20 && code !== 0x09) || code === 0x7f || code > 0xff
}

/** The value without the space, tab, carriage return and line feed `fetch` drops at its ends, found by two scans that each stop at the first other character. */
function trimmedHeaderValue(value: string): string {
  // `charCodeAt` is NaN past either end, which is not a space, so neither scan needs a bound.
  const isSpace = (at: number): boolean => [0x20, 0x09, 0x0d, 0x0a].includes(value.charCodeAt(at))
  let start = 0
  let end = value.length
  while (isSpace(start)) start += 1
  while (isSpace(end - 1)) end -= 1
  return value.slice(start, end)
}

/**
 * The value of the `Authorization` header, without the space, tab, carriage return and line feed
 * at its ends, which `fetch` drops as well. A character left inside that `fetch` refuses would
 * fail every push, so it is refused here, once, naming the option and never the value.
 */
function checkedAuthorization(value: string): string {
  const trimmed = trimmedHeaderValue(value)
  if ([...trimmed].some(isUnsendable)) {
    throw new Error(
      'LokiDestination option "authorization" must not hold a control character or a character above U+00FF'
    )
  }
  return trimmed
}

/** Options of {@link LokiDestination}. */
export interface LokiDestinationOptions {
  /** Base URL of Loki, absolute http(s) with no user info, query or fragment. `/loki/api/v1/push` is appended. */
  url: string
  /**
   * Value of the `Authorization` header, never logged. The space, tab, carriage return and line
   * feed at its ends are dropped, as `fetch` does; a control character or a character above U+00FF
   * inside it throws at construction.
   */
  authorization?: string | undefined
  /** Milliseconds between flushes. Default 5000. */
  flushIntervalMs?: number
  /** Entries that trigger an immediate flush. Default 100; at most `bufferLimit`. */
  batchSize?: number
  /** Entries held while Loki is slow or down; past it the oldest entries are dropped. Default 10000. */
  bufferLimit?: number
  /** Milliseconds a single push may take. Default 10000. */
  timeoutMs?: number
  /** Milliseconds the shutdown flush may take in total. Default 5000. */
  shutdownTimeoutMs?: number
  /** Stream labels. */
  labels: { service: string; deployment?: string }
  /** Replacement for the global `fetch`. */
  fetch?: LokiFetch
  /** Minimum level this destination accepts. */
  minLevel?: LogLevel
}

interface Held {
  readonly level: string
  readonly ts: string
  readonly line: string
  readonly bytes: number
}

const PUSH_PATH = '/loki/api/v1/push'

/** The longest delay a timer keeps: past it Node runs the timer after one millisecond. */
const MAX_BOUND = 2_147_483_647

/** A bound of the options, or its default; anything but a positive integer is refused. */
function positive(value: number | undefined, fallback: number, option: string): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_BOUND) {
    throw new Error(`LokiDestination option "${option}" must be a positive integer`)
  }
  return value
}

/** What a push that was answered means for its batch: only a 4xx other than 408 and 429 refuses it. */
type Verdict = 'sent' | 'refused' | 'retry'

function verdictOf(response: { ok: boolean; status: number }): Verdict {
  if (response.ok) return 'sent'
  const { status } = response
  const refused = status >= 400 && status < 500 && status !== 408 && status !== 429
  return refused ? 'refused' : 'retry'
}

/** Nanosecond timestamp, as a string, of an entry's ISO `time`; the clock when it has none. */
function toNanos(time: unknown): string {
  const ms = typeof time === 'string' ? Date.parse(time) : Number.NaN
  return String(BigInt(Number.isNaN(ms) ? Date.now() : ms) * 1_000_000n)
}

/** Level label and timestamp read from one serialized line. */
function classify(line: string): { level: string; ts: string } {
  try {
    const parsed: unknown = JSON.parse(line)
    // Only an object is its own `Object()`.
    if (Object(parsed) !== parsed || Array.isArray(parsed)) {
      return { level: LOKI_LEVEL_UNPARSED, ts: toNanos(undefined) }
    }
    const { level, time } = parsed as { level?: unknown; time?: unknown }
    // A label value Loki refuses would take the whole batch with it: only a known level becomes one.
    return {
      level: LOG_LEVEL_PRIORITY.find((known) => known === level) ?? LOKI_LEVEL_UNKNOWN,
      ts: toNanos(time)
    }
  } catch {
    return { level: LOKI_LEVEL_UNPARSED, ts: toNanos(undefined) }
  }
}

/** Ships log entries to Loki in batches. */
export class LokiDestination implements ILogDestination {
  readonly name = 'loki'
  readonly minLevel?: LogLevel

  private readonly endpoint: string
  private readonly opts: Required<
    Pick<
      LokiDestinationOptions,
      'flushIntervalMs' | 'batchSize' | 'bufferLimit' | 'timeoutMs' | 'shutdownTimeoutMs'
    >
  >
  private readonly headers: Record<string, string>
  private readonly send: LokiFetch
  private readonly baseLabels: Record<string, string>
  private held: Held[] = []
  private heldBytes = 0
  private dropped = 0
  private reported = false
  private timer: NodeJS.Timeout | undefined
  private inFlight: Promise<void> | undefined
  /** When a full batch may trigger a push again; zero unless the last push is to be retried. */
  private retryAt = 0

  constructor(options: LokiDestinationOptions) {
    let parsed: URL
    try {
      parsed = new URL(options.url)
    } catch {
      throw new Error('LokiDestination option "url" must be an absolute http or https URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('LokiDestination option "url" must be an absolute http or https URL')
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error(
        'LokiDestination option "url" must not carry user info, a query or a fragment'
      )
    }
    this.endpoint = `${parsed.origin}${trimTrailingSlashes(parsed.pathname)}${PUSH_PATH}`
    const batchSize = positive(options.batchSize, 100, 'batchSize')
    const bufferLimit = positive(options.bufferLimit, 10_000, 'bufferLimit')
    // The buffer drops its oldest entry past the limit, so a larger batch could never fill.
    if (batchSize > bufferLimit) {
      throw new Error(
        `LokiDestination option "batchSize" (${batchSize}) must not exceed option "bufferLimit" (${bufferLimit})`
      )
    }
    this.opts = {
      flushIntervalMs: positive(options.flushIntervalMs, 5000, 'flushIntervalMs'),
      batchSize,
      bufferLimit,
      timeoutMs: positive(options.timeoutMs, 10_000, 'timeoutMs'),
      shutdownTimeoutMs: positive(options.shutdownTimeoutMs, 5000, 'shutdownTimeoutMs')
    }
    this.headers = { 'content-type': 'application/json' }
    if (options.authorization !== undefined) {
      this.headers.authorization = checkedAuthorization(options.authorization)
    }
    this.send = options.fetch ?? ((url, init): ReturnType<LokiFetch> => fetch(url, init))
    this.baseLabels = { [LOKI_SERVICE_LABEL]: options.labels.service }
    if (options.labels.deployment !== undefined) {
      this.baseLabels[LOKI_DEPLOYMENT_LABEL] = options.labels.deployment
    }
    if (options.minLevel !== undefined) this.minLevel = options.minLevel
  }

  /** Entries dropped since start: over the buffer limit, or refused by Loki. */
  droppedTotal(): number {
    return this.dropped
  }

  queuedBytes(): number {
    return this.heldBytes
  }

  onInit(): void {
    if (this.timer !== undefined) return
    this.timer = setInterval(() => void this.flush(), this.opts.flushIntervalMs)
    this.timer.unref()
  }

  write(payload: string): void {
    const bytes = Buffer.byteLength(payload)
    const line = payload.endsWith('\n') ? payload.slice(0, -1) : payload
    const { level, ts } = classify(line)
    this.held.push({ level, ts, line, bytes })
    this.heldBytes += bytes
    if (this.held.length > this.opts.bufferLimit) this.dropOldest()
    if (this.held.length >= this.opts.batchSize && performance.now() >= this.retryAt) {
      void this.flush()
    }
  }

  async onShutdown(): Promise<void> {
    clearInterval(this.timer)
    this.timer = undefined
    const deadline = AbortSignal.timeout(this.opts.shutdownTimeoutMs)
    // The clock bounds a `fetch` that never yields a turn for the signal to fire.
    const until = performance.now() + this.opts.shutdownTimeoutMs
    const expired = new Promise<void>((resolve) => {
      deadline.addEventListener('abort', () => resolve())
    })
    while (!deadline.aborted && performance.now() < until) {
      // A push already under way holds the lane; wait for it instead of mistaking its result for ours.
      if (this.inFlight !== undefined) {
        await Promise.race([this.inFlight, expired])
        continue
      }
      if (this.held.length === 0) break
      await this.flush(deadline)
      if (this.retryAt !== 0) break
    }
  }

  /** Makes room for the newest entry by letting the oldest one go. */
  private dropOldest(): void {
    for (const oldest of this.held.splice(0, 1)) this.heldBytes -= oldest.bytes
    this.drop(1)
  }

  private drop(count: number): void {
    this.dropped += count
    if (!this.reported) {
      this.reported = true
      writeStdoutSafely(
        `${JSON.stringify({ level: 'warn', logKey: 'LOGGER_LOKI_DROPPED', msg: 'Loki destination is dropping entries' })}\n`
      )
    }
  }

  private flush(extra?: AbortSignal): Promise<void> {
    if (this.inFlight !== undefined) return this.inFlight
    const run = this.push(extra).finally(() => {
      this.inFlight = undefined
    })
    this.inFlight = run
    return run
  }

  private async push(extra?: AbortSignal): Promise<void> {
    if (this.held.length === 0) return
    const batch = this.held.splice(0, this.opts.batchSize)
    this.heldBytes -= batch.reduce((n, h) => n + h.bytes, 0)
    const byLevel = new Map<string, [string, string][]>()
    for (const h of batch) {
      const values = byLevel.get(h.level) ?? []
      values.push([h.ts, h.line])
      byLevel.set(h.level, values)
    }
    const streams = [...byLevel].map(([level, values]) => ({
      stream: { ...this.baseLabels, [LOKI_LEVEL_LABEL]: level },
      values
    }))
    const timeout = AbortSignal.timeout(this.opts.timeoutMs)
    const signal = extra ? AbortSignal.any([timeout, extra]) : timeout
    const answer = await this.post(JSON.stringify({ streams }), signal)
    // A throw, a rejection, a timeout and a promise baseline that does not hold leave the verdict at retry.
    this.retryAt = answer === 'retry' ? performance.now() + this.opts.flushIntervalMs : 0
    if (answer === 'sent') {
      this.reported = false
      return
    }
    if (answer === 'refused') {
      this.drop(batch.length)
      return
    }
    this.requeue(batch)
  }

  /** One push, and what its answer means for the batch. */
  private async post(body: string, signal: AbortSignal): Promise<Verdict> {
    // What came back is decided inside the wait and read here from a box of ours: the promise of an
    // injected `fetch` is never awaited outside `awaitOutcome`.
    const verdict: { value: Verdict } = { value: 'retry' }
    await tag(
      new IntrinsicPromise<void>((resolve) => {
        // A `fetch` may ignore the signal, so the wait ends on it too. A listener left there
        // would keep the batch until the signal fires.
        const end = (): void => {
          signal.removeEventListener('abort', end)
          resolve()
        }
        signal.addEventListener('abort', end)
        awaitOutcome(async () => {
          const response = await this.send(this.endpoint, {
            method: 'POST',
            headers: this.headers,
            body,
            redirect: 'manual',
            signal
          })
          verdict.value = verdictOf(response)
          // Nothing reads the body, and an unread one holds its socket.
          awaitOutcome(
            () => response.body?.cancel(),
            () => undefined
          )
        }, end)
      })
    )
    return verdict.value
  }

  /** Puts a batch that could not be sent back in front, within the buffer limit. */
  private requeue(batch: Held[]): void {
    const room = Math.max(0, this.opts.bufferLimit - this.held.length)
    const kept = batch.slice(batch.length - Math.min(room, batch.length))
    if (kept.length < batch.length) this.drop(batch.length - kept.length)
    // Not `unshift(...kept)`: every entry would be an argument, and a large batch has too many.
    this.held = kept.concat(this.held)
    this.heldBytes += kept.reduce((n, h) => n + h.bytes, 0)
  }
}
