/**
 * The only code of the admin subpath that talks to the store.
 *
 * Layer: admin, services. It sends `GET` to the constant paths of {@link StorePath} and nothing else, with a timeout, the
 * caller's signal and a cap on the bytes read; `scripts/check-admin-readonly.mjs` holds the build to
 * that. Every failure is a {@link LogStoreUnavailableException} whose `cause` is the original.
 */
import {
  LogStoreNotConfiguredException,
  LogStoreUnavailableException
} from '../errors/log-query.errors'
import type {
  LogQueryFetch,
  ResolvedLoggerAdminOptions
} from '../interfaces/admin-options.interface'

/** The paths the surface reads. A path outside this list cannot be requested. */
export type StorePath =
  | '/loki/api/v1/query_range'
  | '/loki/api/v1/query'
  | '/loki/api/v1/labels'
  | '/loki/api/v1/label/service_name/values'
  | '/loki/api/v1/label/level/values'

/** The store answered with a status that is not a success. */
export class StoreStatusError extends Error {
  constructor(readonly status: number) {
    super(`store answered ${status}`)
    this.name = 'StoreStatusError'
  }
}

const decoder = new TextDecoder()

/** Reads at most `max` bytes of a body; a longer one is an error rather than a cut answer. */
async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<string> {
  if (body === null) throw new Error('empty body')
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) throw new Error('response over the cap')
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  let text = ''
  for (const chunk of chunks) text += decoder.decode(chunk, { stream: true })
  return text + decoder.decode()
}

/** Lets go of a body nobody reads, which would hold its socket; failing to changes nothing. */
async function discard(body: ReadableStream<Uint8Array> | null): Promise<void> {
  try {
    await body?.cancel()
  } catch {
    // The status of the refusal is the failure to report, not this one.
  }
}

/** Sends the reads of the log query surface. */
export class StoreClient {
  private readonly send: LogQueryFetch

  constructor(private readonly options: ResolvedLoggerAdminOptions) {
    this.send = options.fetch ?? ((url, init): ReturnType<LogQueryFetch> => fetch(url, init))
  }

  /** True when a store URL was given. */
  get configured(): boolean {
    return this.options.storeUrl !== undefined
  }

  /**
   * Reads one JSON answer from the store.
   *
   * @param path - One of the constant paths.
   * @param params - The query string parameters, encoded here.
   * @param signal - The caller's signal, joined with the configured timeout.
   * @returns The parsed body, not yet trusted.
   * @throws {LogStoreNotConfiguredException} When no store URL was given.
   * @throws {LogStoreUnavailableException} On any failure to get a readable answer.
   */
  async get(
    path: StorePath,
    params: readonly (readonly [string, string])[],
    signal?: AbortSignal
  ): Promise<unknown> {
    const base = this.options.storeUrl
    if (base === undefined) throw new LogStoreNotConfiguredException()
    const query = new URLSearchParams()
    for (const [name, value] of params) query.append(name, value)
    const timeout = AbortSignal.timeout(this.options.timeoutMs)
    const joined = signal === undefined ? timeout : AbortSignal.any([timeout, signal])
    const headers: Record<string, string> = { accept: 'application/json' }
    if (this.options.authorization !== undefined) headers.authorization = this.options.authorization
    try {
      const response = await this.send(`${base}${path}?${query.toString()}`, {
        method: 'GET',
        // The store is the configured address and no other: a redirect is a failure.
        redirect: 'error',
        headers,
        signal: joined
      })
      if (!response.ok) {
        await discard(response.body)
        throw new StoreStatusError(response.status)
      }
      const text = await readCapped(response.body, this.options.maxResponseBytes)
      return JSON.parse(text) as unknown
    } catch (error) {
      throw new LogStoreUnavailableException(error)
    }
  }
}
