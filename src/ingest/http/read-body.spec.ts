/**
 * How much of a request's body is read, over a stream that stands for the request.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { PassThrough } from 'node:stream'

import { readBody } from './read-body'
import type { IngestRequest } from './read-body'

function incoming(
  headers: Record<string, string> = {},
  extra: Record<string, unknown> = {}
): PassThrough & IngestRequest {
  return Object.assign(new PassThrough(), { headers, ...extra }) as unknown as PassThrough &
    IngestRequest
}

describe('readBody', () => {
  it('returns the bytes of a stream and counts them', async () => {
    const req = incoming()
    const read = readBody(req, 8)
    req.write('abcd')
    req.end('efgh')

    await expect(read).resolves.toEqual({ body: Buffer.from('abcdefgh'), bytes: 8 })
  })

  it('stops holding the body once it passes the limit and drains the rest', async () => {
    const req = incoming()
    const read = readBody(req, 4)
    req.write('abc')
    req.write('def')

    await expect(read).resolves.toEqual({ body: undefined, bytes: 6 })
    expect(req.listenerCount('data')).toBe(0)
    expect(req.readableFlowing).toBe(true)
    req.end('ghi')
  })

  it('reads nothing when the declared length passes the limit', async () => {
    const req = incoming({ 'content-length': '9' })

    await expect(readBody(req, 8)).resolves.toEqual({ body: undefined, bytes: 9 })
    expect(req.listenerCount('data')).toBe(0)
    expect(req.readableFlowing).toBe(true)
  })

  it('takes what a parser of the host already read, with the declared length', async () => {
    const value = { v: 1 }

    await expect(
      readBody(incoming({ 'content-length': '7' }, { body: value }), 8)
    ).resolves.toEqual({ body: value, bytes: 7 })
  })

  it.each(['gzip', 'br', ''])(
    'has no size for a parsed body that came with the encoding "%s"',
    async (encoding) => {
      const headers = { 'content-length': '7', 'content-encoding': encoding }

      const read = await readBody(incoming(headers, { body: { v: 1 } }), 8)

      expect(read).toEqual({ body: undefined, bytes: Number.NaN })
    }
  )

  it.each(['identity', 'Identity'])(
    'takes the declared length of a parsed body sent as "%s"',
    async (encoding) => {
      const headers = { 'content-length': '7', 'content-encoding': encoding }

      await expect(readBody(incoming(headers, { body: { v: 1 } }), 8)).resolves.toEqual({
        body: { v: 1 },
        bytes: 7
      })
    }
  )

  it('has no size for a parsed body without a declared length', async () => {
    const read = await readBody(incoming({}, { body: { v: 1 } }), 8)

    expect(read.bytes).toBeNaN()
  })

  it('does not wait on a stream something else already consumed', async () => {
    const req = incoming()
    req.end()
    req.resume()
    await new Promise((resolve) => req.on('end', resolve))

    const read = await readBody(req, 8)

    expect(read).toEqual({ body: undefined, bytes: Number.NaN })
  })

  it.each(['error', 'close'])('gives no size when the stream ends in %s', async (event) => {
    const req = incoming()
    const read = readBody(req, 8)
    req.write('a')
    req.emit(event, new Error('cut'))

    await expect(read).resolves.toEqual({ body: undefined, bytes: Number.NaN })
  })

  it('reads a body whose declared length is exactly the limit', async () => {
    const req = incoming({ 'content-length': '4' })
    const read = readBody(req, 4)
    req.end('abcd')

    await expect(read).resolves.toEqual({ body: Buffer.from('abcd'), bytes: 4 })
  })
})
