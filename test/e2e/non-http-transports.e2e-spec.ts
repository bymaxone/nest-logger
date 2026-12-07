/**
 * E2E: HTTP logging covers HTTP only. For GraphQL resolvers and microservice handlers the
 * interceptor and the exception filter step aside, so the handler runs and the client receives what
 * Nest sends without them. Bound by hand to a gateway, the filter logs the error.
 *
 * Layer: e2e, server (`HttpLoggingInterceptor`, `HttpExceptionFilter`).
 */
import { WsAdapter } from '@nestjs/platform-ws'
import { WsAdapter as FloorWsAdapter } from 'platform-ws-floor'

import {
  exceptionEvents,
  graphql,
  hybridApp,
  INTERNAL,
  REGISTRATIONS,
  REJECTED,
  send,
  tcpApp,
  wsApp,
  wsSend
} from './support/transport-apps'

describe.each(REGISTRATIONS)('Logger E2E — non-HTTP transports, %s', (label, register) => {
  const capturesExceptions = label !== 'forRoot without exception capture'
  let hybrid: Awaited<ReturnType<typeof hybridApp>>

  beforeAll(async () => {
    hybrid = await hybridApp(register)
  })

  afterAll(async () => {
    hybrid.client.close()
    await hybrid.app.close()
  })

  /** The entries written from now on, read when the returned function is called. */
  const written = (): (() => Array<Record<string, unknown>>) => {
    const before = hybrid.collector.payloads.length
    return () => hybrid.collector.entries().slice(before)
  }

  it('logs an HTTP request and answers its error (the control)', async () => {
    const since = written()
    const ok = await fetch(`${hybrid.url}/ping`)
    const rejected = await fetch(`${hybrid.url}/rejected`)

    expect([ok.status, await ok.json()]).toEqual([200, { pong: true }])
    expect(await rejected.json()).toMatchObject({ message: REJECTED })
    const logKeys = since().map((entry) => entry['logKey'])
    expect(logKeys).toContain('HTTP_REQUEST_SUCCESS')
    expect(logKeys.includes('HTTP_EXCEPTION_HANDLED')).toBe(capturesExceptions)
  })

  it('runs a GraphQL resolver and writes no HTTP line for it', async () => {
    const since = written()

    const body = await graphql(hybrid.url, 'ping')

    expect(body).toEqual({ data: { ping: 'pong' } })
    expect(JSON.stringify(since())).not.toContain('HTTP_')
  })

  it('answers a GraphQL error with the error the resolver threw', async () => {
    const body = await graphql(hybrid.url, 'rejected')

    expect(body.errors?.map((error) => error.message)).toEqual([REJECTED])
  })

  it('answers an unknown GraphQL error as with no filter, and Nest logs it', async () => {
    const since = written()

    const body = await graphql(hybrid.url, 'failed')

    expect(body.errors?.map((error) => error.message)).toEqual([INTERNAL])
    expect(since().map((entry) => entry['msg'])).toContain(INTERNAL)
  })

  it('runs a TCP handler of the hybrid application and keeps the RpcException', async () => {
    await expect(send(hybrid.client, 'ping')).resolves.toBe('pong')
    await expect(send(hybrid.client, 'rejected')).resolves.toEqual({
      rejectedWith: { status: 'error', message: REJECTED }
    })
  })

  it('sends no detail of an unknown error to a TCP client, and Nest logs it', async () => {
    const since = written()

    const reply = await send(hybrid.client, 'failed')

    expect(reply).toEqual({
      rejectedWith: { status: 'error', message: 'Internal server error' }
    })
    expect(since().map((entry) => entry['msg'])).toContain(INTERNAL)
  })

  it('runs a gateway handler', async () => {
    await expect(wsSend(hybrid.url, 'ping', 3_000)).resolves.toBe(
      JSON.stringify({ event: 'pong', data: 'pong' })
    )
  })

  it('raises the exception event of Nest for a gateway error when no filter is bound', async () => {
    const before = exceptionEvents.length

    await wsSend(hybrid.url, 'rejected', 500)

    expect(exceptionEvents.slice(before)).toEqual([
      expect.objectContaining({ status: 'error', message: REJECTED })
    ])
  })

  it('logs the error of a gateway handler the filter is bound to', async () => {
    const since = written()
    const before = exceptionEvents.length

    await wsSend(hybrid.url, 'bound', 500)

    expect(since().map((entry) => entry['msg'])).toContain(REJECTED)
    expect(exceptionEvents.slice(before)).toEqual([])
  })
})

describe.each(REGISTRATIONS)('Logger E2E — a TCP microservice, %s', (_label, register) => {
  let service: Awaited<ReturnType<typeof tcpApp>>

  beforeAll(async () => {
    service = await tcpApp(register)
  })

  afterAll(async () => {
    await service.close()
  })

  it('runs the handler and keeps the RpcException', async () => {
    await expect(send(service.client, 'ping')).resolves.toBe('pong')
    await expect(send(service.client, 'rejected')).resolves.toEqual({
      rejectedWith: { status: 'error', message: REJECTED }
    })
  })
})

describe('Logger E2E — the filter bound to a gateway on an adapter that catches no rejection', () => {
  // An alias of @nestjs/platform-ws 11.1.18: there a rejecting handler is an uncaught exception.
  let server: Awaited<ReturnType<typeof wsApp>>

  beforeAll(async () => {
    server = await wsApp(FloorWsAdapter, false)
  })

  afterAll(async () => {
    await server.app.close()
  })

  it('logs the error and keeps answering', async () => {
    await wsSend(server.url, 'bound', 500)

    expect(server.collector.entries().map((entry) => entry['msg'])).toContain(REJECTED)
    await expect(wsSend(server.url, 'ping', 3_000)).resolves.toBe(
      JSON.stringify({ event: 'pong', data: 'pong' })
    )
  })
})

describe('Logger E2E — a gateway bound to the filter as a whole', () => {
  let server: Awaited<ReturnType<typeof wsApp>>

  beforeAll(async () => {
    server = await wsApp(WsAdapter, true)
  })

  afterAll(async () => {
    await server.app.close()
  })

  it('answers with the exception event of a handler that binds BaseWsExceptionFilter', async () => {
    const before = exceptionEvents.length

    await wsSend(server.url, 'answered', 500)

    expect(exceptionEvents.slice(before)).toEqual([
      expect.objectContaining({ status: 'error', message: REJECTED })
    ])
  })
})
