/**
 * A page for the browser reporter's tests: the globals it reads, with every listener, beacon and
 * request recorded.
 *
 * Layer: browser, tests. Installed over `globalThis` and put back by `uninstall`.
 */

type Handler = (event: unknown) => void

const NAMES = ['document', 'navigator', 'fetch', 'addEventListener', 'removeEventListener'] as const

/** What a test may stub in the page. */
export class FakePage {
  /** The listeners now registered, by event type, whichever target they sit on. */
  readonly listeners = new Map<string, Set<Handler>>()
  /** `document.visibilityState`. */
  visibility: 'visible' | 'hidden' = 'visible'
  /** How many times the page's cookie was read. */
  cookieReads = 0
  readonly beacon = jest.fn<boolean, [string, Blob]>(() => true)
  readonly fetch = jest.fn<Promise<Response>, [string, RequestInit]>(() =>
    Promise.resolve(new Response(null, { status: 204 }))
  )
  private readonly saved = new Map<string, PropertyDescriptor | undefined>()

  /** Puts the fake page in place of the real globals. */
  install(): void {
    const add = (type: string, handler: Handler): void => {
      const set = this.listeners.get(type) ?? new Set<Handler>()
      set.add(handler)
      this.listeners.set(type, set)
    }
    const remove = (type: string, handler: Handler): void => {
      this.listeners.get(type)?.delete(handler)
    }
    const page = this
    const fake: Record<(typeof NAMES)[number], unknown> = {
      document: {
        addEventListener: add,
        removeEventListener: remove,
        get visibilityState() {
          return page.visibility
        },
        get cookie() {
          page.cookieReads += 1
          return ''
        }
      },
      navigator: { sendBeacon: this.beacon },
      fetch: this.fetch,
      addEventListener: add,
      removeEventListener: remove
    }
    for (const name of NAMES) {
      this.saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
      Object.defineProperty(globalThis, name, {
        value: fake[name],
        configurable: true,
        writable: true
      })
    }
  }

  /** Puts the real globals back. */
  uninstall(): void {
    for (const name of NAMES) {
      const saved = this.saved.get(name)
      if (saved === undefined) Reflect.deleteProperty(globalThis, name)
      else Object.defineProperty(globalThis, name, saved)
    }
  }

  /** How many listeners are registered, of one type or of every type. */
  count(type?: string): number {
    return [...this.listeners]
      .filter(([key]) => type === undefined || key === type)
      .reduce((sum, [, set]) => sum + set.size, 0)
  }

  /** Delivers an event to what listens for its type. */
  emit(type: string, event: unknown = {}): void {
    for (const handler of [...(this.listeners.get(type) ?? [])]) handler(event)
  }

  /** The bodies of the requests sent so far, parsed. */
  sent(): { v: number; release: string; app?: string; reports: Record<string, unknown>[] }[] {
    return this.fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string))
  }
}
