/**
 * Real applications that serve HTTP, GraphQL, TCP and WebSocket handlers, with the logger module
 * imported.
 *
 * Layer: e2e support.
 */
import 'reflect-metadata'
import type { AddressInfo, Server } from 'node:net'
import {
  BadRequestException,
  Controller,
  Get,
  Module,
  UseFilters,
  type DynamicModule,
  type INestApplication,
  type INestApplicationContext,
  type Type,
  type WebSocketAdapter
} from '@nestjs/common'
import { APP_FILTER, NestFactory } from '@nestjs/core'
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo'
import { GraphQLModule, Query, Resolver } from '@nestjs/graphql'
import {
  ClientProxyFactory,
  MessagePattern,
  RpcException,
  Transport,
  type ClientProxy,
  type MicroserviceOptions
} from '@nestjs/microservices'
import { WsAdapter } from '@nestjs/platform-ws'
import {
  BaseWsExceptionFilter,
  SubscribeMessage,
  WebSocketGateway,
  WsException
} from '@nestjs/websockets'
import { firstValueFrom, timeout } from 'rxjs'
import { WebSocket } from 'ws'
import { BymaxLoggerModule, HttpExceptionFilter, PinoLoggerService } from '@bymax-one/nest-logger'
import type { BymaxLoggerModuleOptions, ILogDestination } from '@bymax-one/nest-logger'

import { LOOPBACK_HOST } from './loopback-listen'

/** A sink that keeps every payload it is given. */
export class Collector implements ILogDestination {
  readonly name = 'collector'
  readonly payloads: string[] = []

  write(payload: string): void {
    this.payloads.push(payload)
  }

  /** Every entry written so far, parsed. */
  entries(): Array<Record<string, unknown>> {
    return this.payloads.map((line) => JSON.parse(line) as Record<string, unknown>)
  }
}

/** The message of a rejection. */
export const REJECTED = 'handler-said-no'

/** The message of an error that is not meant for a client. */
export const INTERNAL = 'internal-detail'

@Controller()
class Handlers {
  @Get('ping')
  ping(): { pong: boolean } {
    return { pong: true }
  }

  @Get('rejected')
  rejected(): never {
    throw new BadRequestException(REJECTED)
  }

  @MessagePattern('ping')
  rpcPing(): string {
    return 'pong'
  }

  @MessagePattern('rejected')
  rpcRejected(): never {
    throw new RpcException(REJECTED)
  }

  @MessagePattern('failed')
  rpcFailed(): never {
    throw new Error(INTERNAL)
  }
}

@Resolver()
class Queries {
  @Query('ping')
  ping(): string {
    return 'pong'
  }

  @Query('rejected')
  rejected(): never {
    throw new BadRequestException(REJECTED)
  }

  @Query('failed')
  failed(): never {
    throw new Error(INTERNAL)
  }
}

/** What Nest emits as `exception` on a gateway socket; socket.io sends it on, `ws` keeps it local. */
export const exceptionEvents: unknown[] = []

@WebSocketGateway()
class Gateway {
  handleConnection(socket: WebSocket): void {
    socket.on('exception', (event: unknown) => exceptionEvents.push(event))
  }

  @SubscribeMessage('ping')
  ping(): { event: string; data: string } {
    return { event: 'pong', data: 'pong' }
  }

  @SubscribeMessage('rejected')
  rejected(): never {
    throw new WsException(REJECTED)
  }

  @UseFilters(HttpExceptionFilter)
  @SubscribeMessage('bound')
  bound(): never {
    throw new WsException(REJECTED)
  }
}

/** A gateway the filter is bound to as a whole, with one handler that takes Nest's own filter. */
@UseFilters(HttpExceptionFilter)
@WebSocketGateway()
class BoundGateway {
  handleConnection(socket: WebSocket): void {
    socket.on('exception', (event: unknown) => exceptionEvents.push(event))
  }

  @UseFilters(BaseWsExceptionFilter)
  @SubscribeMessage('answered')
  answered(): never {
    throw new WsException(REJECTED)
  }
}

/** Registers the exception filter by hand, as `forRootAsync` asks of an application. */
@Module({ providers: [{ provide: APP_FILTER, useClass: HttpExceptionFilter }] })
class FilterByHand {}

type Registration = (options: BymaxLoggerModuleOptions) => Array<DynamicModule | Type>

/** The ways an application imports the module. */
export const REGISTRATIONS: ReadonlyArray<[string, Registration]> = [
  ['forRoot', (options) => [BymaxLoggerModule.forRoot(options)]],
  [
    'forRootAsync with the filter registered by hand',
    (options) => [BymaxLoggerModule.forRootAsync({ useFactory: () => options }), FilterByHand]
  ],
  [
    'forRoot without exception capture',
    (options) => [
      BymaxLoggerModule.forRoot({
        ...options,
        http: { isEnabled: true, shouldCaptureExceptions: false }
      })
    ]
  ]
]

/** An application module that serves the handlers, with the logger writing to `collector`. */
function appModule(
  register: Registration,
  collector: Collector,
  isHttpServed: boolean,
  gateway: Type = Gateway
): Type {
  // GraphQL and the gateway need an HTTP server, which a plain microservice does not have.
  const served = isHttpServed
    ? [
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          typeDefs: 'type Query { ping: String rejected: String failed: String }',
          playground: false
        })
      ]
    : []

  @Module({
    imports: [
      ...register({
        service: { name: 'e2e-transports', version: '0.0.0' },
        destinations: [collector],
        http: { isEnabled: true }
      }),
      ...served
    ],
    controllers: [Handlers],
    providers: isHttpServed ? [Queries, gateway] : []
  })
  class AppModule {}

  return AppModule
}

const TCP = { transport: Transport.TCP, options: { host: LOOPBACK_HOST, port: 0 } } as const

/** A client of the TCP server that listens on `server`. */
function tcpClient(server: Server): ClientProxy {
  const { port } = server.address() as AddressInfo
  return ClientProxyFactory.create({
    transport: Transport.TCP,
    options: { host: LOOPBACK_HOST, port }
  })
}

/** What a TCP client receives for `pattern`: the reply, or the error it is rejected with. */
export async function send(client: ClientProxy, pattern: string): Promise<unknown> {
  try {
    return await firstValueFrom(client.send(pattern, {}).pipe(timeout(3_000)))
  } catch (error: unknown) {
    return { rejectedWith: error }
  }
}

/** A hybrid application: HTTP, GraphQL and WebSocket on one server, plus a TCP microservice. */
export async function hybridApp(
  register: Registration
): Promise<{ app: INestApplication; url: string; client: ClientProxy; collector: Collector }> {
  const collector = new Collector()
  const app = await NestFactory.create(appModule(register, collector, true), { logger: false })
  app.useLogger(app.get(PinoLoggerService))
  const microservice = app.connectMicroservice<MicroserviceOptions>(TCP, { inheritAppConfig: true })
  app.useWebSocketAdapter(new WsAdapter(app))
  await app.startAllMicroservices()
  await app.listen(0, LOOPBACK_HOST)
  const client = tcpClient(microservice.unwrap<Server>())
  return { app, url: await app.getUrl(), client, collector }
}

/** A microservice with no HTTP server at all. */
export async function tcpApp(
  register: Registration
): Promise<{ close: () => Promise<void>; client: ClientProxy; collector: Collector }> {
  const collector = new Collector()
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    appModule(register, collector, false),
    { ...TCP, logger: false }
  )
  app.useLogger(app.get(PinoLoggerService))
  await app.listen()
  const client = tcpClient(app.unwrap<Server>())
  const close = async (): Promise<void> => {
    client.close()
    await app.close()
  }
  return { close, client, collector }
}

/** A WebSocket application on the given adapter, with the gateway bound as a whole or the default one. */
export async function wsApp(
  Adapter: new (app: INestApplicationContext) => WebSocketAdapter,
  isBoundAsAWhole: boolean
): Promise<{ app: INestApplication; url: string; collector: Collector }> {
  const collector = new Collector()
  const gateway = isBoundAsAWhole ? BoundGateway : Gateway
  const [, register] = REGISTRATIONS[0] as [string, Registration]
  const app = await NestFactory.create(appModule(register, collector, true, gateway), {
    logger: false
  })
  app.useLogger(app.get(PinoLoggerService))
  app.useWebSocketAdapter(new Adapter(app))
  await app.listen(0, LOOPBACK_HOST)
  return { app, url: await app.getUrl(), collector }
}

/** The body of a GraphQL response to `{ field }`. */
export async function graphql(
  url: string,
  field: string
): Promise<{ data?: unknown; errors?: Array<{ message: string }> }> {
  const response = await fetch(`${url}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: `{ ${field} }` })
  })
  return (await response.json()) as { data?: unknown; errors?: Array<{ message: string }> }
}

/** Sends one event to the gateway and resolves with the first reply, or `null` after `waitMs`. */
export async function wsSend(url: string, event: string, waitMs: number): Promise<string | null> {
  const socket = new WebSocket(url.replace('http', 'ws'))
  await new Promise((resolve) => socket.once('open', resolve))
  const reply = await new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), waitMs)
    socket.once('message', (data) => {
      clearTimeout(timer)
      resolve(String(data))
    })
    socket.send(JSON.stringify({ event, data: {} }))
  })
  socket.close()
  return reply
}
