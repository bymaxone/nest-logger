/**
 * Pins the store client where the service specs do not reach: the global `fetch` it falls back to
 * and the cap on a streamed body.
 *
 * Layer: server, tests. The admin subpath.
 */
import { resolveAdminOptions } from '../config/resolve-admin-options'
import { streamOf } from '../test-support'
import { StoreClient } from './store-client'

describe('StoreClient', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('falls back to the global fetch with GET and the encoded parameters', async () => {
    const spy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: 1 })))
    const client = new StoreClient(resolveAdminOptions({ storeUrl: 'http://loki.local:3100' }))

    const body = await client.get('/loki/api/v1/query', [['query', '{a="b c"}']])

    expect(body).toEqual({ ok: 1 })
    const [url, init] = spy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://loki.local:3100/loki/api/v1/query?query=%7Ba%3D%22b+c%22%7D')
    expect(init.method).toBe('GET')
  })

  it('refuses a body that grows past the cap across chunks, and a multibyte one split between them', async () => {
    const capped = new StoreClient(
      resolveAdminOptions({
        storeUrl: 'http://loki.local:3100',
        maxResponseBytes: 6,
        fetch: async () => ({ ok: true, status: 200, body: streamOf('"abc', 'def"') })
      })
    )

    await expect(capped.get('/loki/api/v1/query', [])).rejects.toMatchObject({
      response: { code: 'logger.store_unavailable' }
    })

    const split = new StoreClient(
      resolveAdminOptions({
        storeUrl: 'http://loki.local:3100',
        fetch: async () => ({
          ok: true,
          status: 200,
          body: new ReadableStream<Uint8Array>({
            start(controller): void {
              const bytes = new TextEncoder().encode('"é"')
              controller.enqueue(bytes.slice(0, 2))
              controller.enqueue(bytes.slice(2))
              controller.close()
            }
          })
        })
      })
    )
    await expect(split.get('/loki/api/v1/query', [])).resolves.toBe('é')
  })
})
