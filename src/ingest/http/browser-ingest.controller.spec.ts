/**
 * The mounted route over doubles of the request and the response.
 *
 * Layer: server, tests. The ingest subpath.
 */
import type { ServerResponse } from 'node:http'
import { PassThrough } from 'node:stream'

import type { BrowserIngestService } from '../services/browser-ingest.service'
import { BrowserIngestController } from './browser-ingest.controller'
import type { IngestRequest } from './read-body'
import { resolveIngestOptions } from '../config/resolve-ingest-options'

const admit = jest.fn()
const receive = jest.fn()
const controller = new BrowserIngestController(
  { admit, receive } as unknown as BrowserIngestService,
  resolveIngestOptions({})
)

function incoming(extra: Record<string, unknown>): IngestRequest {
  return Object.assign(new PassThrough(), {
    headers: {},
    socket: {},
    ...extra
  }) as unknown as IngestRequest
}

interface Answer {
  res: ServerResponse
  headers: Record<string, string>
  end: jest.Mock
}

function answer(): Answer {
  const headers: Record<string, string> = {}
  const end = jest.fn()
  const res = {
    statusCode: 0,
    setHeader: (name: string, value: string) => {
      headers[name] = value
    },
    end
  } as unknown as ServerResponse
  return { res, headers, end }
}

const accepted = { outcome: 'accepted', accepted: 1, dropped: 0 }

describe('BrowserIngestController', () => {
  it('reads the client from what the framework reports, and the body after admission', async () => {
    admit.mockResolvedValue({ clientKey: 'k', userAgent: 'ua' })
    receive.mockResolvedValue(accepted)
    const req = incoming({
      ip: '203.0.113.7',
      host: 'app.example',
      body: { v: 1 },
      headers: {
        'user-agent': 'ua',
        origin: 'https://app.example',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'content-length': '7',
        'x-forwarded-for': '198.51.100.1',
        'x-forwarded-host': 'evil.example'
      }
    })
    const { res, end } = answer()

    await controller.receive(req, res)

    expect(admit).toHaveBeenCalledWith(
      {
        ip: '203.0.113.7',
        userAgent: 'ua',
        origin: 'https://app.example',
        secFetchSite: 'same-origin',
        host: 'app.example'
      },
      'application/json'
    )
    expect(receive).toHaveBeenCalledWith({ clientKey: 'k', userAgent: 'ua' }, { v: 1 }, 7)
    expect(res.statusCode).toBe(204)
    expect(end).toHaveBeenCalledWith()
  })

  it.each([
    [{ socket: { remoteAddress: '203.0.113.9' }, headers: { host: 'h' } }, '203.0.113.9', 'h'],
    [{}, '', '']
  ])('falls back to the socket and the Host header', async (extra, ip, host) => {
    admit.mockResolvedValue({ outcome: 'origin_refused', accepted: 0, dropped: 0 })

    await controller.receive(incoming(extra), answer().res)

    expect(admit.mock.calls[0]?.[0]).toMatchObject({ ip, host })
  })

  it('never reads the body of a refused request, and names the wait', async () => {
    admit.mockResolvedValue({
      outcome: 'rate_limited',
      accepted: 0,
      dropped: 0,
      retryAfterSeconds: 9
    })
    const req = incoming({})
    const resume = jest.spyOn(req, 'resume')
    const { res, headers } = answer()

    await controller.receive(req, res)

    expect(receive).not.toHaveBeenCalled()
    expect(resume).toHaveBeenCalled()
    expect(req.listenerCount('data')).toBe(0)
    expect(res.statusCode).toBe(429)
    expect(headers).toEqual({ 'Retry-After': '9' })
  })

  it('answers 500 with no body when something throws', async () => {
    admit.mockRejectedValue(new Error('broken'))
    const { res, end } = answer()

    await controller.receive(incoming({}), res)

    expect(res.statusCode).toBe(500)
    expect(end).toHaveBeenCalledWith()
  })

  it.each([
    ['too_large', 413, { Connection: 'close' }],
    ['invalid', 400, {}]
  ])(
    'closes the connection of a %s answer only when its body is left',
    async (outcome, status, sent) => {
      admit.mockResolvedValue({ outcome, accepted: 0, dropped: 0 })
      const { res, headers } = answer()

      await controller.receive(incoming({}), res)

      expect(res.statusCode).toBe(status)
      expect(headers).toEqual(sent)
    }
  )
})
