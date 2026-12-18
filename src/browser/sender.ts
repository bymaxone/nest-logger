/**
 * The queue and the transport of the browser reporter.
 *
 * Layer: browser. One request is in flight at a time. A failed one is tried again after a backoff, and
 * a refused one is dropped. It never throws and says nothing about its own failures.
 */

/** How the queue is bounded and paced. */
export interface SenderLimits {
  readonly maxQueue: number
  readonly maxBatch: number
  readonly maxBytes: number
  readonly interval: number
}

const BACKOFF_MAX_MS = 300_000
const BEACON_TYPE = 'text/plain;charset=UTF-8'

/**
 * How long a `Retry-After` asks to wait, in milliseconds: a number of seconds or an HTTP date.
 * Never more than `BACKOFF_MAX_MS`, which keeps a timer inside its 2^31-1 range. A value that is
 * not finite, or that is not in the future, asks for nothing.
 */
function wait(header: string | null): number {
  const asked = Number(header) * 1000 || Date.parse(String(header)) - Date.now() || 0
  return Number.isFinite(asked) ? Math.min(BACKOFF_MAX_MS, Math.max(0, asked)) : 0
}

/** Holds reports as JSON text and sends them in batches no larger than their bounds. */
export class Sender {
  readonly #queue: string[] = []
  readonly #endpoint: string
  readonly #head: string
  readonly #limits: SenderLimits
  #timer: ReturnType<typeof setTimeout> | undefined
  #blocked = false
  #busy = false
  #failures = 0
  #until = 0
  #stopped = false

  /**
   * @param endpoint - Where the batches go.
   * @param head - The batch up to the first report: `{"v":1,"release":…,"reports":[`.
   * @param limits - The bounds of the queue and of a batch.
   */
  constructor(endpoint: string, head: string, limits: SenderLimits) {
    this.#endpoint = endpoint
    this.#head = head
    this.#limits = limits
  }

  /** Adds a report, dropping the oldest when the queue is full, and sends when a batch is full. */
  push(report: string): void {
    if (this.#stopped) return
    if (this.#queue.length >= this.#limits.maxQueue) this.#queue.shift()
    this.#queue.push(report)
    if (this.#queue.length >= this.#limits.maxBatch && !this.#blocked) void this.flush()
    else this.#arm(this.#limits.interval)
  }

  /** Sends the queue, a request after another, until it is empty or a request fails. */
  async flush(): Promise<void> {
    if (this.#busy || this.#blocked || this.#queue.length === 0) return
    this.#busy = true
    this.#disarm()
    const { body, items } = this.#take()
    try {
      const response = await this.#post(body)
      if (response.ok) this.#failures = 0
      else if (response.status === 429 || response.status >= 500) {
        this.#retry(items, wait(response.headers.get('retry-after')))
      }
    } catch {
      this.#retry(items, 0)
    }
    this.#busy = false
    await this.flush()
  }

  /** Sends the whole queue now, as beacons that outlive the page, unless a server asked it to wait. */
  hide(): void {
    if (Date.now() < this.#until) return
    this.#disarm()
    while (this.#queue.length > 0) {
      const { body } = this.#take()
      if (!this.#beacon(body)) void this.#fallback(body)
    }
  }

  /** Drops what is queued and cancels the timer; nothing is sent after. */
  stop(): void {
    this.#stopped = true
    this.#disarm()
    this.#queue.length = 0
  }

  /** The next body, from the front of the queue, bounded by count and by UTF-8 bytes. */
  #take(): { body: string; items: string[] } {
    const items: string[] = []
    const bytes = (text: string): number => new TextEncoder().encode(text).length
    let size = bytes(this.#head) + 2
    while (this.#queue.length > 0 && items.length < this.#limits.maxBatch) {
      const next = bytes(this.#queue[0] as string) + (items.length > 0 ? 1 : 0)
      if (items.length > 0 && size + next > this.#limits.maxBytes) break
      size += next
      items.push(this.#queue.shift() as string)
    }
    return { body: `${this.#head}${items.join(',')}]}`, items }
  }

  /** A beacon the browser did not take goes as a request; its failure is not reported. */
  async #fallback(body: string): Promise<void> {
    try {
      await this.#post(body)
    } catch {
      /* the page is going away and nobody is left to tell */
    }
  }

  #post(body: string): Promise<Response> {
    return fetch(this.#endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'same-origin'
    })
  }

  /** Whether the browser took the beacon; one that throws or refuses counts as not taken. */
  #beacon(body: string): boolean {
    try {
      return navigator.sendBeacon(this.#endpoint, new Blob([body], { type: BEACON_TYPE }))
    } catch {
      return false
    }
  }

  #arm(ms: number): void {
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined
      this.#blocked = false
      void this.flush()
    }, ms)
  }

  #disarm(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
  }

  /** Puts a failed batch back in front, and waits: full jitter from 1 s, the longer of that and `after`. */
  #retry(items: string[], after: number): void {
    if (this.#stopped) return
    this.#failures += 1
    const ceiling = Math.min(BACKOFF_MAX_MS, 1000 * 2 ** this.#failures)
    this.#queue.unshift(...items)
    this.#queue.splice(0, this.#queue.length - this.#limits.maxQueue)
    this.#blocked = true
    this.#until = Date.now() + after
    this.#disarm()
    this.#arm(Math.max(after, 1000 + Math.random() * (ceiling - 1000)))
  }
}
