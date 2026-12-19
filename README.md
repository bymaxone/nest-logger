<p align="center">
  <img src="https://img.shields.io/badge/%40bymax--one-nest--logger-000000?style=for-the-badge&logo=nestjs&logoColor=E0234E" alt="@bymax-one/nest-logger" />
</p>

<h1 align="center">@bymax-one/nest-logger</h1>

<p align="center">
  <strong>Structured JSON logging for NestJS</strong><br />
  <sub>Pino 10 · OpenTelemetry · PII Redaction · Multi-Destination · Multi-Tenant · Zero Runtime Dependencies</sub>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bymax-one/nest-logger"><img src="https://img.shields.io/npm/v/@bymax-one/nest-logger?style=flat-square&colorA=000000&colorB=000000" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@bymax-one/nest-logger"><img src="https://img.shields.io/npm/dm/@bymax-one/nest-logger?style=flat-square&colorA=000000&colorB=000000" alt="npm downloads" /></a>
  <a href="https://github.com/bymaxone/nest-logger/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/bymaxone/nest-logger/ci.yml?branch=main&style=flat-square&colorA=000000&label=CI" alt="CI status" /></a>
  <a href="https://github.com/bymaxone/nest-logger/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-100%25-brightgreen?style=flat-square&colorA=000000" alt="coverage" /></a>
  <a href="https://github.com/bymaxone/nest-logger/blob/main/docs/mutation_testing_results.md"><img src="https://img.shields.io/badge/mutation-100%25-brightgreen?style=flat-square&colorA=000000" alt="mutation score" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/bymaxone/nest-logger"><img src="https://api.scorecard.dev/projects/github.com/bymaxone/nest-logger/badge?style=flat-square" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.bestpractices.dev/projects/17674"><img src="https://www.bestpractices.dev/projects/17674/badge" alt="OpenSSF Best Practices" /></a>
  <a href="https://github.com/bymaxone/nest-logger/blob/main/LICENSE"><img src="https://img.shields.io/github/license/bymaxone/nest-logger?style=flat-square&colorA=000000&colorB=000000" alt="license" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-26%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" /></a>
</p>

<p align="center">
  <a href="https://github.com/bymaxone/nest-logger">GitHub</a> ·
  <a href="https://github.com/bymaxone/nest-logger/issues">Issues</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-api-reference">API Reference</a> ·
  <a href="https://github.com/bymaxone/nest-logger-example">Example App</a>
</p>

---

## ✨ Overview

`@bymax-one/nest-logger` replaces ad-hoc `console.log` and legacy Winston setups with a structured logging pipeline. Every entry is a JSON object carrying a `logKey` (`MODULE_ACTION_RESULT` convention), `requestId`, `tenantId` and, when OpenTelemetry is active, the correlated `traceId`/`spanId`.

The library has **zero direct dependencies**: every package arrives as a peer dependency, so you control exact versions and the supply chain stays small.

- **🎯 One module, the whole pipeline** — logger service, HTTP access log, exception filter, context propagation, redaction and destinations arrive in a single `forRoot()`.
- **🔌 Your sinks, your rules** — implement `ILogDestination` for Loki, Postgres, a rolling file or anything else. No hidden transport dependencies.
- **🔒 Redacted by default** — 71 sensitive field names (passwords, tokens, card data, MFA secrets, LGPD documents, credential headers, the snake and kebab spellings of the common credential names) are censored down to 100 levels of nesting. Domain-specific names are yours to add via `redactPaths`.
- **⚡ Cheap on the hot path** — singleton providers, one composed Pino mixin and a single-pass redactor. The shipped configuration sustains about 274,000 entries/s (see [Performance](#-performance)).
- **🔭 Correlated when you need it** — with an active OpenTelemetry span, `traceId`/`spanId`/`traceFlags` land in every entry; without the peer the mixin steps aside at zero cost.

---

## 🔥 Features

- ✅ **Structured JSON** with `MODULE_ACTION_RESULT` log keys and an exported regex for CI
- ✅ **NestJS `LoggerService` bridge**: framework logs flow through Pino
- ✅ **PII redaction by default**: 71 field names censored to a 100-level ceiling, append-only list
- ✅ **Per-field size guard**: an oversized field becomes a truncation envelope
- ✅ **OpenTelemetry correlation**: `traceId`/`spanId`/`traceFlags` from the active span, validated
- ✅ **Stable resource identity** and opt-in semconv error fields with `Error.cause` chains
- ✅ **`AsyncLocalStorage` context**: `requestId`, `tenantId`, `userId` without prop drilling
- ✅ **HTTP access log before guards**: 401/403/429 and 404 are logged, URLs normalized, query stripped
- ✅ **Pluggable destinations** with managed lifecycle; a failing sink never reaches the app
- ✅ **Dev-friendly output**: opt-in `PrettyDevDestination` with a configurable view
- ✅ **Zero runtime dependencies**, optional subpath exports, strict TypeScript, 100% coverage and mutation score

---

## 📦 Subpath Exports

One package, separate entry points — import only what your app needs:

| Subpath           | Import                                 | Purpose                                                                                                                                                           |                              Dependencies                               |
| ----------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------: |
| **Server**        | `@bymax-one/nest-logger`               | NestJS module, logger service, interceptor, filter, decorators, destinations                                                                                      |                 NestJS 12, pino, rxjs, reflect-metadata                 |
| **Shared**        | `@bymax-one/nest-logger/shared`        | Types, constants, the log-key regex — `LogLevel`, `LogEntry`, `ServiceMetadata`, `ResolvedServiceMetadata`, `EmittedServiceResource`, `EmittedDeploymentResource` |                                  None                                   |
| **Observability** | `@bymax-one/nest-logger/observability` | The Prometheus counters and the readiness check of the logger, for `@bymax-one/nest-core` (see [Metrics and health](#-metrics-and-health))                        | `@bymax-one/nest-core` and `@prometheus-io/client`, both optional peers |
| **Loki**          | `@bymax-one/nest-logger/loki`          | `LokiDestination`: ships entries to Grafana Loki in batches (see [Shipping to Loki](#-shipping-to-loki-and-reading-it-back))                                      |                                  None                                   |
| **Admin**         | `@bymax-one/nest-logger/admin`         | `BymaxLoggerAdminModule`, `LogQueryService` and `describeLoggingPolicy`: read-only queries over the Loki store                                                    |                                NestJS 12                                |
| **Ingest**        | `@bymax-one/nest-logger/ingest`        | `BymaxLoggerIngestModule`: takes the reports of a browser application into the log (see [Reports from the browser](#-reports-from-the-browser))                   |                                NestJS 12                                |
| **Browser**       | `@bymax-one/nest-logger/browser`       | `createBrowserReporter`: the helper a page uses to send its errors, contract violations and web vitals to the ingest route (see [In the page](#in-the-page))      |                                  None                                   |

```
shared (zero deps)
     ↑
  server
     ↑
observability (optional peers)
```

The `/shared` subpath is safe to import in isomorphic code, test helpers, CLI scripts, or shared packages that must not pull in NestJS.

---

> [!TIP]
> Prefer to learn from a working app? See [nest-logger-example](https://github.com/bymaxone/nest-logger-example), a full NestJS project wired with this library.

## 🚀 Quick Start

### 1. Install

```bash
pnpm add @bymax-one/nest-logger
```

Requires **Node.js 26 or later** and **NestJS 12**. The package is **ESM only**: it ships no CommonJS build. Load it with `import`; `require()` of it works through the `require(esm)` of Node.

The library ships `"dependencies": {}`, so install the **peer dependencies** yourself:

```bash
# Server subpath (required)
pnpm add @nestjs/common @nestjs/core pino reflect-metadata rxjs

# Optional — pretty local output via PrettyDevDestination
pnpm add -D pino-pretty

# Optional — OpenTelemetry trace correlation
pnpm add @opentelemetry/api @opentelemetry/sdk-node

# Optional — the /observability subpath (Prometheus counters and the readiness check)
pnpm add @bymax-one/nest-core @prometheus-io/client
```

> [!WARNING]
> **Under pnpm, `-D` does not guarantee that a peer is absent from a production image**: it was measured present after both `pnpm prune --prod` and a clean `pnpm install --prod --frozen-lockfile`. Under npm or yarn a pruned devDependency really is gone. Do not rely on packaging to keep `PrettyDevDestination` out of production: it refuses to initialize when `NODE_ENV` is exactly `production`, but in any other environment that feeds a log pipeline (staging, an unset `NODE_ENV`) it writes ANSI colour that the pipeline cannot parse. Gate it on an explicit configuration value.

`@opentelemetry/api` is resolved lazily. When it is absent the trace mixin steps aside silently; a copy that is installed but broken is reported once on `stderr` as `LOGGER_OTEL_API_BROKEN`. The published declarations depend on no HTTP framework's types: the interceptor, filter and request-id middleware use structural contracts (`LoggableRequest`, `LoggableResponse`, `NextHandler`) that an Express request and response satisfy as-is. `LoggableRequest` carries `headers`, `method`, `url`, and optionally `originalUrl`, `ip` and `user`; the `userId` of an HTTP entry is `user.sub`, else `user.id`. `LoggableResponse` carries `statusCode`, `writableFinished`, `setHeader`, `status(code).json(body)` and `on('close', listener)`, which a custom adapter must provide for the terminal entry to be written.

### 2. Register the module

```typescript
// app.module.ts
import { Module } from '@nestjs/common'
import { BymaxLoggerModule } from '@bymax-one/nest-logger'

@Module({
  imports: [
    BymaxLoggerModule.forRoot({
      service: { name: 'my-app', version: '1.0.0' },
      level: 'info',
      http: { isEnabled: true }
    })
  ]
})
export class AppModule {}
```

Stdout is wired automatically — with no `destinations` configured, `DefaultStdoutDestination` is the default sink, so this is all you need to be logging structured JSON. A non-empty `destinations` list replaces it (see [Destinations](#destinations-replace-stdout)).

### 3. Async configuration with `ConfigService`

```typescript
// app.module.ts
import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { BymaxLoggerModule } from '@bymax-one/nest-logger'

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    BymaxLoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        service: {
          name: cfg.getOrThrow<string>('OTEL_SERVICE_NAME'),
          version: cfg.getOrThrow<string>('RELEASE_SHA')
        },
        level: cfg.get('LOG_LEVEL') ?? 'info',
        http: { isEnabled: true }
      })
    })
  ]
})
export class AppModule {}
```

`forRootAsync` also accepts `useClass` or `useExisting` with a class implementing `BymaxLoggerModuleOptionsFactory` (see the Configuration section). Options from any form pass the same validation as `forRoot`, and an error thrown while producing them fails module initialisation.

> [!IMPORTANT]
> **`forRootAsync` does not register the exception filter.** With `http.isEnabled` it registers the access log, but `HTTP_EXCEPTION_HANDLED` and `HTTP_EXCEPTION_UNHANDLED` are not emitted and `http.shouldCaptureExceptions` has no effect. Register it yourself:
>
> ```typescript
> import { Module } from '@nestjs/common'
> import { APP_FILTER } from '@nestjs/core'
> import { HttpExceptionFilter } from '@bymax-one/nest-logger'
>
> @Module({ providers: [{ provide: APP_FILTER, useClass: HttpExceptionFilter }] })
> export class LoggingFilterModule {}
> ```

### 4. Inject the logger in a service

```typescript
// payments.service.ts
import { Injectable } from '@nestjs/common'
import { InjectLogger, PinoLoggerService } from '@bymax-one/nest-logger'

@Injectable()
export class PaymentsService {
  constructor(
    @InjectLogger(PaymentsService.name)
    private readonly logger: PinoLoggerService
  ) {}

  async refund(paymentId: string, amount: number, requestedBy: string) {
    this.logger.info('PAYMENT_REFUND_REQUESTED', 'Refund requested', requestedBy, {
      paymentId,
      amount
    })

    try {
      const result = await this.stripe.refunds.create({ payment_intent: paymentId, amount })
      this.logger.info('PAYMENT_REFUND_SUCCESS', 'Refund processed', requestedBy, {
        paymentId,
        stripeRefundId: result.id
      })
      return result
    } catch (err) {
      this.logger.errorStructured(
        'PAYMENT_REFUND_FAILED',
        err instanceof Error ? err : new Error(String(err)),
        requestedBy,
        { paymentId, amount }
      )
      throw err
    }
  }
}
```

Output (JSON, production) for the `PAYMENT_REFUND_SUCCESS` call above, with the options from step 2:

```json
{
  "level": "info",
  "time": "2026-05-28T10:12:44.512Z",
  "service": { "name": "my-app", "version": "1.0.0" },
  "deployment": { "environment": { "name": "production" } },
  "context": "PaymentsService",
  "paymentId": "pi_xyz",
  "stripeRefundId": "re_abc",
  "logKey": "PAYMENT_REFUND_SUCCESS",
  "userId": "u_42",
  "event.name": "payment.refund.success",
  "msg": "Refund processed"
}
```

`requestId` and `tenantId` are added when the call runs inside an HTTP request that passed through the request-ID middleware (`tenantId` only when the request carries the tenant header), and `traceId` and `spanId` when an OpenTelemetry span is active (see [OpenTelemetry correlation](#-opentelemetry-correlation)). Outside a request, as in the flow above, they are absent.

Output (pretty-print, development):

```
[10:12:44.512] INFO (my-app): PAYMENT_REFUND_SUCCESS
    paymentId: "pi_xyz"
    stripeRefundId: "re_abc"
```

### 5. Next steps

Wire the access log in `main.ts` with `applyAccessLog(app)` (see [HTTP Logging](#-http-logging)), enable [OpenTelemetry correlation](#-opentelemetry-correlation), and read the Configuration tables for every option.

---

## ⚙️ Configuration

Full options reference for `BymaxLoggerModule.forRoot(options)`:

A key that holds `undefined` or `null` is read as not set, in the options and in each group, so its default applies; `false`, `0` and `''` are values you set and are judged as such, and `service` is required.

### Top-level options

| Option                       | Type                                          | Default                                             | Description                                                                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service.name`               | `string`                                      | **Required**                                        | Service name emitted in every log entry                                                                                                                                                                                                                                                                    |
| `service.version`            | `string`                                      | **Required**                                        | Release version/SHA emitted in every log entry                                                                                                                                                                                                                                                             |
| `service.namespace`          | `string`                                      | —                                                   | OTel `service.namespace` (**Stable**) — the group the service belongs to                                                                                                                                                                                                                                   |
| `service.instanceId`         | `string`                                      | —                                                   | OTel `service.instance.id` (**Stable**). **Never generated** — supply it from the platform. See [Resource identity](#resource-identity)                                                                                                                                                                    |
| `service.environment`        | `string`                                      | `NODE_ENV`                                          | OTel `deployment.environment.name` (**Stable**). The deprecated `deployment.environment` is never emitted                                                                                                                                                                                                  |
| `resourceFormat`             | `'nested' \| 'flat'`                          | `'nested'`                                          | Shape of the identity fields. `'flat'` emits the dotted attribute names verbatim                                                                                                                                                                                                                           |
| `eventNameField`             | `string \| false`                             | `'event.name'`                                      | Field carrying the derived event name (`PAYMENT_FAILED` → `payment.failed`). `false` disables it                                                                                                                                                                                                           |
| `errorFormat`                | `'pino' \| 'semconv' \| 'both'`               | `'pino'`                                            | `'both'` adds `exception.*` and `error.type` beside `err.*`; `'semconv'` replaces them                                                                                                                                                                                                                     |
| `level`                      | `LogLevel`                                    | `'info'` when `NODE_ENV=production`, else `'debug'` | Minimum log level. One of `fatal \| error \| warn \| info \| debug \| trace`, in lower case. Anything else, such as Pino's `silent`, `'FATAL'` or a numeric level, makes `forRoot` throw when it is called, and `forRootAsync` throw at bootstrap                                                          |
| `redactPaths`                | `string[]`                                    | `[]`                                                | Additional `@pinojs/redact` paths (each at most 256 characters), applied on top of the default coverage                                                                                                                                                                                                    |
| `redactStrategy`             | `'names' \| 'paths'`                          | `'names'`                                           | Engine behind the DEFAULT set. `'paths'` is the legacy `@pinojs/redact` expansion (four-level ceiling, much slower)                                                                                                                                                                                        |
| `shouldDisableDefaultRedact` | `boolean`                                     | `false`                                             | Skip the default PII coverage entirely. ⚠️ Emits `LOGGER_BOOTSTRAP_WARNING` at startup — document why                                                                                                                                                                                                      |
| `redactCensor`               | `string`                                      | `'[REDACTED]'`                                      | Replacement value written in place of every redacted field                                                                                                                                                                                                                                                 |
| `maxEntrySizeBytes`          | `number`                                      | `65536`                                             | UTF-8 byte ceiling per serialized field, a whole number from 1 to 2147483647 (`err` + any custom serializer); over it the value becomes a truncation envelope                                                                                                                                              |
| `maxStringLength`            | `number`                                      | unset (a string is written whole)                   | A cut for long string values, an integer from 64 to 2147483647; a value it cuts ends with `…[truncated]`. Not every string is cut (`err` is not): see [Bounded string length](#bounded-string-length)                                                                                                      |
| `destinationHookTimeoutMs`   | `number`                                      | `10000`                                             | Longest `onInit` or `onRegistryReady` of a destination, in ms (an integer from 1 to 2147483647). An `onInit` that does not settle in time counts as one that threw: the destination is failed, skipped and reported, and stays inactive if the call settles later. A hung `onInit` may leak what it opened |
| `errorOwnFields`             | `'all' \| 'safe'`                             | `'all'`                                             | Which own fields of an error are written. `'all'` writes every one; `'safe'` writes an allow-list of operational names plus `errorOwnFieldNames` (see [Error fields](#error-fields)). A binary value is written as its size in both. Recommended: `'safe'`                                                 |
| `errorOwnFieldNames`         | `readonly string[]`                           | `[]`                                                | Own-field names `'safe'` writes beside its default list, matched exactly; ignored under `'all'`                                                                                                                                                                                                            |
| `isGlobal`                   | `boolean`                                     | `true`                                              | Register the module as `@Global()`                                                                                                                                                                                                                                                                         |
| `shouldUseAsNestLogger`      | `boolean`                                     | `true`                                              | **Deprecated, not read.** Call `BymaxLoggerModule.useNestLogger(app)` in `main.ts` instead                                                                                                                                                                                                                 |
| `serializers`                | `Record<string, (input: unknown) => unknown>` | `{}`                                                | Custom Pino serializers, merged with the defaults. A `req` serializer of your own receives the redaction walk's copy of the request, which has no `headers`: read the headers you need from `rawHeaders`, or log them under another key                                                                    |
| `timestamp`                  | `() => string`                                | `() => new Date().toISOString()`                    | Custom timestamp function. Its return value is converted with `String()` and written as the JSON string `time`, so a quote or a new line in it cannot break the line. A function that throws makes the log call throw                                                                                      |
| `destinations`               | `ILogDestination[]`                           | `[new DefaultStdoutDestination()]`                  | The sinks entries are written to. ⚠️ A non-empty list **replaces** that default — see [Destinations](#destinations-replace-stdout)                                                                                                                                                                         |

### `http` options

| Option                         | Type                           | Default                                                                  | Description                                                                                                                                                                                                          |
| ------------------------------ | ------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `http.isEnabled`               | `boolean`                      | `false`                                                                  | Register `HttpLoggingInterceptor` (and, on `forRoot`, `HttpExceptionFilter`) globally                                                                                                                                |
| `http.shouldCaptureExceptions` | `boolean`                      | `true`                                                                   | Capture unhandled HTTP exceptions and emit `HTTP_EXCEPTION_UNHANDLED`. `forRoot` only: see the note under [Async configuration](#3-async-configuration-with-configservice)                                           |
| `http.shouldGenerateRequestId` | `boolean`                      | `true`                                                                   | Generate a `requestId` when the inbound request header is absent                                                                                                                                                     |
| `http.excludePaths`            | `RegExp[]`                     | `[/^\/health$/, /^\/health\/live$/, /^\/health\/ready$/, /^\/metrics$/]` | Paths that bypass HTTP logging. Use anchored, linear-time regexes (ReDoS-safe)                                                                                                                                       |
| `http.secretPathSegments`      | `RegExp[]`                     | `[]`                                                                     | Extra patterns for a path segment that carries a credential, added to the built-in ones. Each is tested against one decoded segment: anchor it and keep it linear-time                                               |
| `http.tenantIdHeader`          | `string \| false`              | `'x-tenant-id'`                                                          | Request header carrying the tenant identifier, or `false` to read none. A value from the header is what the client asserted: see [Inbound `x-request-id` and tenant header](#inbound-x-request-id-and-tenant-header) |
| `http.tenantIdResolver`        | `(req) => string \| undefined` | none                                                                     | Resolves the tenant id on the server side. When given it is the only source and the header is not read                                                                                                               |

### Option details

- Every option is type-checked at startup: a wrong type (the string `'false'` for a boolean, say) throws `[BymaxLoggerModule] options.<path> …` and names what was received by type, never by value.
- `service.name` and `service.version` must be strings that are not blank after `trim()`.
- `redactPaths` entries must be non-empty strings in `@pinojs/redact` path syntax. That is the engine Pino ships from `10.1.0`; `10.0.0` ships `slow-redact` in its place. A malformed path (`a..b`, `a[`) is not checked by the module: Pino refuses it while the logger is built, with an error that is not prefixed `[BymaxLoggerModule]`.
- Each `destinations` entry must be an object with a non-empty string `name` and a `write` function; `onInit`, `onShutdown` and `onRegistryReady`, when present, must be functions. Anything else is refused at startup with `[BymaxLoggerModule] options.destinations[i] …`.
- `serializers` must be a plain object whose every value is a function; a key `err` replaces the default `err` serializer.
- `http.excludePaths` replaces the default list instead of adding to it, and the defaults are exact anchored paths: `[/^\/health$/]` stops excluding `/metrics`.
- `http.tenantIdResolver` is synchronous; a returned promise counts as no tenant.
- A destination's `minLevel` can only narrow: it receives entries at the stricter of its `minLevel` and the module `level`. A value that is not a `LogLevel`, or a getter that throws, is ignored and the module level applies.
- A destination's `queuedBytes()` that throws or returns a number that is not finite counts as `0`.
- There is no retry and no back-off: a destination that initialized and keeps failing keeps receiving entries, and keeps being reported (throttled). One that needs to back off does so itself.

### `otel` options

| Option                              | Type                          | Default        | Description                                                                                          |
| ----------------------------------- | ----------------------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| `otel.shouldAutoInjectTraceContext` | `boolean`                     | `true`         | Detect `@opentelemetry/api` and inject `traceId`/`spanId` via Pino mixin                             |
| `otel.fieldFormat`                  | `'camelCase' \| 'snake_case'` | `'camelCase'`  | Field names in log entries: `traceId`/`spanId` vs `trace_id`/`span_id`                               |
| `otel.traceIdField`                 | `string`                      | `'traceId'`    | Field name for the trace ID; `fieldFormat: 'snake_case'` derives `trace_id` unless this is set       |
| `otel.spanIdField`                  | `string`                      | `'spanId'`     | Field name for the span ID; `fieldFormat: 'snake_case'` derives `span_id` unless this is set         |
| `otel.traceFlagsField`              | `string`                      | `'traceFlags'` | Field name for the trace flags; `fieldFormat: 'snake_case'` derives `trace_flags` unless this is set |

### `shutdown` options

Shutdown first drains the queue each destination holds, and for the default stdout destination also what `process.stdout` has not yet handed to its reader, then calls, in reverse registration order, the `onShutdown` of each destination that did not fail to initialize. One budget covers the drain and every `onShutdown`, so the worst case is `shutdown.timeoutMs`, whatever the number of destinations. A destination reached after the budget is spent is named in one stderr line and its `onShutdown` is not called. Keep the budget below the grace period your platform gives the process, together with whatever else shuts down in it. Entries logged after the drain ended, by a host that logs in its own shutdown hook, are not waited for. Keep `shutdown.drainTimeoutMs` below `shutdown.timeoutMs`: a drain equal to the total, and a short total whose default drain is capped to it, leave no time for `onShutdown` when a queue never empties, and every `onShutdown` is then skipped and named.

| Option                    | Type     | Default | Description                                                                                                                                                                                                                                                         |
| ------------------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shutdown.timeoutMs`      | `number` | `10000` | Total shutdown budget in ms, covering the drain and every `onShutdown` (an integer from 1 to 2147483647)                                                                                                                                                            |
| `shutdown.drainTimeoutMs` | `number` | `5000`  | Longest the drain may take, in ms, and not above `shutdown.timeoutMs`; left unset it is `timeoutMs` when that is below `5000`. When it ends with entries still queued, one stderr line names the destinations and the size of what each holds, and shutdown goes on |

### `destinationQueue` options

Pino hands every entry to a destination whether or not the destination has taken the last one, so a destination slower than the application, or a stdout whose reader has stalled, queues without limit and the process grows until it is killed. The module bounds what each destination may hold. Past the bound it drops the **new** entry for that destination, counts it, and says so: one stderr line for the first drop and then at most one every 10 seconds per destination, with the destination's name, the number dropped and the limit, never an entry's content, and a last line at shutdown with the total. The other destinations still receive the entry.

The count is the module's own queue in front of the destination plus what the destination reports through `ILogDestination.queuedBytes`, which the default stdout destination does for `process.stdout`, so a stalled stdout is bounded too. One entry is always accepted when nothing is held, so a bound smaller than an entry cannot drop everything. When every destination failed `onInit`, the one elected to write entries to stdout as a last resort is bounded on what `process.stdout` holds; a failed destination that is not elected receives nothing and is never bounded.

**A stalled stdout consumer now loses entries past `destinationQueue.maxBytes` instead of growing the process; set `0` to restore the old behaviour.** Measured on 400000 lines to a pipe nobody reads: the process grew by 289865728 bytes with no bound and by 69681152 bytes with a 4 MiB bound.

An entry still queued when the process ends is lost. `process.exit()` does not wait for a queue: measured on a pipe, 568 of 200000 lines were delivered after `process.exit()`, and `await app.close()` before the exit delivers them all, within the `shutdown` budget above. The same holds for a `SIGTERM` with `app.enableShutdownHooks()`: Nest raises the signal again when the hooks return, which ends the process, so the drain is the last chance for what stdout holds. Measured on Linux with node 24, a reader slower than the writer received all 30002 lines with the wait, and 739 of 30000 without it. A reader that never reads holds the drain to `shutdown.drainTimeoutMs`, and one stderr line names the bytes stdout still held. After `await app.close()` without a signal, a process whose stdout reader has stalled stays alive until the pipe drains; the platform ends it at its grace period (`SIGKILL`), and what stdout held then is lost.

| Option                      | Type     | Default    | Description                                                                                                              |
| --------------------------- | -------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| `destinationQueue.maxBytes` | `number` | `33554432` | The most UTF-8 bytes of NDJSON one destination may hold queued: an integer from 1024 to 2147483647, or `0` for no bound. |

### Options from a class

`forRootAsync` accepts a class that produces the options, for when they depend on a provider already in the DI graph. It implements `BymaxLoggerModuleOptionsFactory`; pass it as `useClass` (the module instantiates it) or `useExisting` (an instance another module provides). `createLoggerOptions()` may return the options or a promise of them.

For example, `createLoggerOptions()` can return `{ service: { name: this.cfg.getOrThrow('OTEL_SERVICE_NAME'), version: this.cfg.getOrThrow('RELEASE_SHA') } }`, registered with `forRootAsync({ imports: [ConfigModule], useClass: LoggerOptionsFactory })`.

---

## 🌐 HTTP Logging

HTTP logging covers HTTP only. For a GraphQL resolver or a microservice handler, the interceptor and the exception filter step aside: they write no entry, the handler runs, and its errors are answered and logged by Nest as they are with no filter. Nest applies one `APP_FILTER` to an error, so where the library's filter is the one selected, another catch-all `APP_FILTER` of yours does not run for a GraphQL or microservice error either; import its module after `BymaxLoggerModule`, or, with `forRoot`, set `http.shouldCaptureExceptions: false`. Do not bind `HttpExceptionFilter` to a WebSocket gateway: there it only logs the error, and the client receives no `exception` event. A global filter does not reach a gateway, so an unbound gateway keeps Nest's reply. Where `HttpExceptionFilter` is bound to a whole gateway, a handler gets that reply back by binding `BaseWsExceptionFilter`: the handler's filter wins.

Set `http.isEnabled: true`, then wire the access log with `applyAccessLog(app)` in `main.ts` (recommended, see below) or `applyRequestIdMiddleware(consumer)`. The access log is recorded from **middleware** and emits six `HTTP_REQUEST_*` keys; the exception filter adds the last two:

| Log key                     | When                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `HTTP_REQUEST_START`        | Request received                                                                                      |
| `HTTP_REQUEST_SUCCESS`      | 2xx response                                                                                          |
| `HTTP_REQUEST_REDIRECT`     | 3xx response                                                                                          |
| `HTTP_REQUEST_CLIENT_ERROR` | 4xx response                                                                                          |
| `HTTP_REQUEST_SERVER_ERROR` | 5xx response                                                                                          |
| `HTTP_REQUEST_ABORTED`      | Connection closed before the response was delivered                                                   |
| `HTTP_EXCEPTION_HANDLED`    | `HttpException` below 500, or a thrown value that exposes a 4xx status, caught by the filter (`warn`) |
| `HTTP_EXCEPTION_UNHANDLED`  | `HttpException` of 500 or more, or any other thrown value, caught by the filter (`error`)             |

The levels are `info` for `HTTP_REQUEST_START`, `HTTP_REQUEST_SUCCESS` and `HTTP_REQUEST_REDIRECT`, `warn` for `HTTP_REQUEST_CLIENT_ERROR` and `HTTP_REQUEST_ABORTED`, and `error` for `HTTP_REQUEST_SERVER_ERROR`. `HTTP_REQUEST_START` carries `method`, `url`, `fullUrl`, `ip` and `userAgent` (`ip` is personal data). `HTTP_REQUEST_SERVER_ERROR` and `HTTP_EXCEPTION_UNHANDLED` carry the error as `err`. A terminal entry carries `method`, `url`, `statusCode` and `duration`; a 4xx thrown by a pipe or the handler adds `errorMessage`, and a 5xx that neither of them threw is logged with a synthesized `Error`. The exception entries carry `method`, `url` and `status`, and `bodyParserType` for some body-parser refusals.

`HTTP_REQUEST_START` is emitted **before guards**, so it carries no `userId`: authentication runs in a guard and there is no principal yet. The acting user is on the terminal entry. Both entries carry the same `requestId`.

URLs are normalized (`/users/550e8400-e29b-41d4-a716-446655440000` becomes `/users/:id`) so label cardinality stays bounded. The **query string is stripped** from every logged URL and from the message of a logged exception, because a magic-link token in a query parameter is a secret no key-name redaction can scrub out of a string. Only a literal `?` starts a query. A path segment that looks like a credential (a long hex value, a JWT, an opaque token, an email address, or a dotted token such as `ya29.…` or `v4.local.…` of which any dot-separated part is a long opaque token) is written as `:redacted` in `url`, `fullUrl` and the not-found message, and `http.secretPathSegments` adds your own patterns. `fullUrl` is the raw path without its query or fragment and with those segments replaced, not the request as received. A long camelCase or Pascal-case name cannot be told from a token and is replaced too. A secret the rules cannot see, such as `;jsessionid=...` in a segment, stays in `url`, and the message of a 5xx error is the application's own text, which is not scrubbed. A `#fragment` is removed like the query, and user info (`user:password@`) is written as `REDACTED:REDACTED@`; a password that holds an unencoded `/` or `\` is not recognised, and a URL written as free text in a message of your own is not changed.

For a body that does not parse (`entity.parse.failed`), one the parser's `verify` refuses (`entity.verify.failed`), or an unsupported content encoding or charset, `HTTP_EXCEPTION_HANDLED` carries a fixed message and the parser `type` in `bodyParserType`, because the parser's message can quote what the client sent. While `HttpExceptionFilter` is registered it also writes the response: an `HttpException` keeps its own body, a thrown value that exposes a 4xx status becomes `{ statusCode, message }`, and any other error becomes `500 { statusCode: 500, message: 'Internal server error' }`; the application owns the response only when it registers no such filter. A plain `HttpException`, not a subclass, whose response and status are those of a `cause` that exposes a 4xx does not keep its own body, and that is how NestJS 12 rebuilds some parser errors. It is answered `{ statusCode, message }`, with a fixed message for an unsupported encoding or charset. The access log, the logging interceptor, the unexpected-error sink and the Nest-style methods of `PinoLoggerService` write the same fixed log message for those parser errors, and so does the error serializer for one kept as the `cause` of another error. That does not cover a parser error you pass to `errorStructured` or as a field, what your own `toJSON` returns, one you keep in a field of your own error other than `cause` or `errors` (`original`, for one), which can be written with its `body`, the message of a parser error whose status is 500 or more, including what your `verify` wrote in it, nor what nothing walks: a field or child binding with every redaction off, and the message, placeholders and child bindings of the raw logger under `redactStrategy: 'paths'`. A 4xx `http-errors` error with `expose: false` that a middleware passes to `next()` counts as any other error, although NestJS 12 rebuilds it as an `HttpException`. The malformed-JSON case needs the Express adapter, whose exception keeps the parser error as its `cause`. The Fastify adapter is not supported: measured with `@nestjs/platform-fastify` 11.2.9 (Fastify 5.12.8), the same malformed body reaches `HTTP_EXCEPTION_HANDLED` with Fastify's own message and no `bodyParserType`, and the filter's response fails with `res.status(...).json is not a function`. A parser mounted after `app.init()` sits behind the router, so it never runs for a route that matches: that route handles the request without a parsed body (measured: a malformed JSON body to a route answered `201`, and no `HTTP_EXCEPTION_HANDLED` entry was written).

> [!IMPORTANT]
> **Why middleware and not an interceptor.** NestJS runs middleware → guards → interceptors → handler, so an interceptor never sees a request a guard rejected or one that matched no route. Measured against a real backend, 401, 403, 429 and 404 produced no log line at all, which hid brute force and route enumeration. Without the middleware wiring, the interceptor-based behaviour remains, blind spot included.

### Requests rejected before routing

NestJS registers the body parser one line **before** it registers module middleware, so when the parser rejects a body (truncated JSON, a payload over the limit, an unsupported content type) every later handler is skipped. Through `configure(consumer)` that request produces:

| Wiring                                                 | A body the parser rejects produces                        |
| ------------------------------------------------------ | --------------------------------------------------------- |
| `forRoot` with `shouldCaptureExceptions` (the default) | **one** `HTTP_EXCEPTION_HANDLED` line, **no `requestId`** |
| `forRootAsync`, or `shouldCaptureExceptions: false`    | **nothing at all**                                        |

`applyAccessLog(app)` closes both rows. `INestApplication.use()` delegates to the HTTP adapter and `init()` (where the parser is registered) has not run yet, so mounting from `main.ts` lands ahead of the parser, the same way `helmet` and `cookie-parser` are mounted:

```typescript
// main.ts
import { NestFactory } from '@nestjs/core'
import { BymaxLoggerModule, applyAccessLog } from '@bymax-one/nest-logger'
import { AppModule } from './app.module'

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true })
  BymaxLoggerModule.useNestLogger(app)

  // BEFORE the app initializes. init() is where the parser is mounted, and
  // listen() only triggers init() when you have not called it yourself — so a
  // serverless entry point or a test that does `await app.init()` first must
  // mount before THAT, not merely before listen().
  applyAccessLog(app)

  await app.listen(3000)
}

void bootstrap()
```

Mount it **before** `app.init()`: a serverless entry point or a test that calls `await app.init()` first must mount before that, not merely before `listen()`. The access log emits from the response's `'close'` event, so it needs no route match, handler or filter: one line in and one line out for a parser rejection, an unmatched-route 404, a guard rejection and an aborted connection alike.

To open only the correlation scope ahead of the parser, without the access log, call `BymaxLoggerModule.useRequestContext(app)` at the same point. A request the parser refuses then has its `requestId` and the `x-request-id` response header, so an exception filter that reads the id from `LogContextService` can put the same value in its envelope. Register such a filter with `app.useGlobalFilters(...)`, which answers ahead of every `APP_FILTER` provider. Where the library's own filter is registered (`forRoot` with `http.isEnabled`), the import order of modules decides between `APP_FILTER` providers: one in a module imported before `BymaxLoggerModule` was answered by the library's filter in the measurement, one imported after it answered itself.

`applyRequestIdMiddleware(consumer)` remains supported and suits correlation scoped to a route subtree. Wiring both is safe: the correlation middleware adopts an id already in scope and the access log stands down when the lifecycle is already claimed, so nothing is minted or logged twice.

**Delivery is reported separately from status.** `HTTP_REQUEST_ABORTED` is emitted when the connection closed before the response was flushed, and it keeps the real status the server produced rather than inventing one (`499` is not an HTTP status). A fast handler whose client hangs up after the bytes were flushed is reported as the success it was; whether the peer read it is not knowable server-side.

### Unexpected errors behind `@bymax-one/nest-core`

When nest-core's exception filter answers, an unexpected error becomes a fixed `500 BYMAX_INTERNAL_ERROR`, and the access-log line carries the cause only if this package's interceptor saw the error (not for an error raised in a guard or a middleware, or with HTTP logging off). With nest-core 1.6.2 or later, bind `PinoUnexpectedErrorSink` to its `BYMAX_UNEXPECTED_ERROR_SINK` token from a global module:

```typescript
import { Global, Module } from '@nestjs/common'
import { BYMAX_UNEXPECTED_ERROR_SINK } from '@bymax-one/nest-core'
import { PinoUnexpectedErrorSink } from '@bymax-one/nest-logger'

@Global()
@Module({
  providers: [{ provide: BYMAX_UNEXPECTED_ERROR_SINK, useClass: PinoUnexpectedErrorSink }],
  exports: [BYMAX_UNEXPECTED_ERROR_SINK]
})
export class UnexpectedErrorSinkModule {}
```

Import it next to `BymaxLoggerModule`. The binding resolves `PinoLoggerService` because that module is global by default; with `isGlobal: false`, add the same `forRoot`/`forRootAsync` result to the sink module's `imports`, kept in a constant (a second `forRoot` call builds a second logger). Each unexpected error then produces one `error` entry with the key `HTTP_UNEXPECTED_ERROR`:

| Field           | Content                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| `err`           | The original error through the `err` serializer: type, message, scrubbed stack, cause chain, own fields     |
| `method`        | HTTP method                                                                                                 |
| `route`         | Matched route template (`/invoices/:id`), or `<unmatched>` before routing — never the raw URL               |
| `correlationId` | nest-core's correlation id, when one resolved                                                               |
| `repeated`      | On the summary that closes a nest-core window, how many further occurrences it stands for; absent otherwise |
| `errorCode`     | For an `HttpException`, the `code` of its response (flat or under `error`), up to 128 characters            |
| `errorDetails`  | For an `HttpException`, the `details` object of its response, censored like any other metadata              |

`errorCode` and `errorDetails` are written whatever `errorOwnFields` says, and only when the exception carries them; an error that is not an exception, or one whose response cannot be read, is still written without them. `errorDetails` is not size-capped and nest-core withholds details only from the HTTP body, so it can carry what a driver put there, such as a `host:port`: keep access to the log controlled. The sink adds no body, headers or query string. The error is serialized as on every `err` entry, own fields included, so an error that itself carries request data brings it along, under the same key-name redaction. `record()` never throws, so a failing destination cannot change the response. This package does not import nest-core: the class matches its contract by shape, and `IUnexpectedErrorSink` and `UnexpectedErrorReport` are exported for reference.

---

## 🔭 OpenTelemetry Correlation

Initialize the OTel SDK **before** importing NestJS:

```typescript
// main.ts (top of file — before any NestJS import)
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions'

const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME ?? 'my-app',
    [ATTR_SERVICE_VERSION]: process.env.RELEASE_SHA ?? 'dev',
    'deployment.environment': process.env.NODE_ENV ?? 'development'
  }),
  traceExporter: new OTLPTraceExporter({ url: process.env.OTLP_TRACE_ENDPOINT }),
  instrumentations: [
    getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-fs': { enabled: false } // noisy
    })
  ]
})

sdk.start()

process.on('SIGTERM', () => {
  void sdk.shutdown().finally(() => process.exit(0))
})

// NestJS imports come AFTER sdk.start()
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true })
  await app.listen(3000)
}

void bootstrap()
```

Once active, every entry carries `traceId`, `spanId` and `traceFlags`. The logger **observes** the trace context: it never creates spans, installs a context manager or parses `traceparent`. With the API present but no active span, no identifiers are emitted.

**Without OpenTelemetry installed, none of this happens** and there is no error or per-entry warning. The one reported misconfiguration is trace injection enabled while `@opentelemetry/api` cannot be resolved: a single `LOGGER_BOOTSTRAP_WARNING` with reason `OTEL_API_UNAVAILABLE` at startup, because a missing `traceId` would otherwise look like "no active span". The peer is resolved from the library's own module path, falling back to `process.cwd()`, so a Docker `WORKDIR`, a hoisted workspace or a monorepo started at its root does not switch correlation off.

## 🧭 Resource, Events and Errors

### Resource identity

Every entry carries the service identity, using attributes that are **Stable** in Semantic Conventions v1.44.0:

```typescript
BymaxLoggerModule.forRoot({
  service: {
    name: 'checkout-api', // service.name
    version: '2.14.3', // service.version
    namespace: 'payments', // service.namespace
    instanceId: process.env.POD_UID!, // service.instance.id
    environment: 'production' // deployment.environment.name
  }
})
```

```json
{
  "level": "info",
  "time": "2026-08-13T10:00:00.000Z",
  "service": {
    "name": "checkout-api",
    "version": "2.14.3",
    "namespace": "payments",
    "instance": { "id": "pod-7f3a" }
  },
  "deployment": { "environment": { "name": "production" } },
  "logKey": "PAYMENT_FAILED",
  "event.name": "payment.failed",
  "msg": "Payment failed"
}
```

Set `resourceFormat: 'flat'` to emit the dotted names verbatim (`"service.instance.id": "pod-7f3a"`), which is what a collector mapping log fields onto resource attributes reads directly. The deprecated `deployment.environment` spelling is never emitted.

Values resolve once at startup, in this order: explicit `service` options, then `OTEL_SERVICE_NAME` (name only), then `OTEL_RESOURCE_ATTRIBUTES` (`service.namespace=payments,service.version=2.14.3,…`), then `NODE_ENV` (environment only). The order of the two OpenTelemetry variables is the specification's. Reading the variables the SDK reads makes logs and traces agree without depending on the SDK. `service.name` and `service.version` are required and a blank one is refused at startup, so `OTEL_SERVICE_NAME` and the name and version in `OTEL_RESOURCE_ATTRIBUTES` never apply to them in practice; `OTEL_RESOURCE_ATTRIBUTES` fills the optional fields (`namespace`, `instanceId`, `environment`) and keep the logs in step with the SDK when a value is given there too.

> [!IMPORTANT]
> **`service.instance.id` is never generated.** A UUID minted by the logger would not be the OpenTelemetry Resource's, so logs and traces would claim different instances of one process. Supply it from the platform (Kubernetes pod UID, ECS task ARN) or through `OTEL_RESOURCE_ATTRIBUTES`. There is no `OTEL_SERVICE_VERSION` variable in the specification.

### Event names

Structured entries carry a machine-readable name derived from `logKey`, lowercase and dot-namespaced (`PAYMENT_FAILED` → `payment.failed`, `USER_AUTHENTICATION_FAILED` → `user.authentication.failed`). `logKey` itself is never renamed. Calls through the NestJS variadic bridge (`logger.log`, `logger.warn`) carry no log key and get no event name. Keep names low cardinality: identifiers belong in their own fields.

The value is meant for the **`EventName`** field of an OpenTelemetry LogRecord; the same-named `event.name` attribute is deprecated. A JSON line cannot express that distinction, so the carrier key is configurable through `eventNameField` and your collector decides where it lands. `eventNameField: false` emits nothing.

### Error fields

`errorFormat` controls the shape:

```json
// errorFormat: 'pino'  (default)
{ "err": { "type": "PaymentDeclined", "message": "card declined", "stack": "…",
           "cause": { "name": "Error", "message": "gateway timeout" } } }

// errorFormat: 'both'  (adds the semconv fields beside err)
{ "err": { "type": "PaymentDeclined", … },
  "exception.type": "PaymentDeclined",
  "exception.message": "card declined",
  "exception.stacktrace": "…",
  "error.type": "PaymentDeclined" }

// errorFormat: 'semconv'  (err is removed)
{ "exception.type": "PaymentDeclined", "exception.message": "card declined",
  "exception.stacktrace": "…", "error.type": "PaymentDeclined" }
```

All four attributes are **Stable**. `error.type` carries the class name, so it stays low cardinality. `Error.cause` chains are preserved (depth- and width-bounded, circular-safe, redacted like any field) and `AggregateError` members reach the entry as `err.errors`. There is no OpenTelemetry attribute for a cause chain, so these stay under `err`.

An error's own enumerable properties (`code`, `statusCode`, domain fields) travel with it at every depth, including on a nested `cause` and each `AggregateError` member, and pass through the same name-based redaction and size bound as any serializer output. They never shadow a field the serializer derives. Exceptions: the arguments of a failed driver call are not written (`args` and `parameters` are omitted, a `command` object is reduced to its `name`, and an error with a SQLSTATE `code` loses `detail`, `where` and `internalQuery`, which quote the row and the statement), because redaction matches key names and cannot see a value inside a string.

**`errorOwnFields`.** Node's own errors carry values: a failed child process has `stdout` and `stderr`, an `AssertionError` its `actual` and `expected`, a file system error its `path`. A list of names to drop cannot name them all, so the choice is yours:

- `'all'` (the default in 1.x) writes every own field as above.
- `'safe'` (recommended) writes only `code`, `errno`, `syscall`, `signal`, `status`, `statusCode`, `address`, `port`, `hostname` and the PostgreSQL `constraint`, `table`, `column`, `schema` and `routine`, plus the names in `errorOwnFieldNames` (matched exactly), at every depth. `path` is not on the list; add it if a path is not data to you. Under `'safe'` an `Error` is written from its own fields and its `toJSON` is not called (an HTTP client's `toJSON` may carry the request); any other `toJSON` is called once, as `JSON.stringify` would, and its result is censored. A serializer then receives a plain error-like object instead of an `Error` instance.

The `name` of an error is written as `type` (and as `exception.type` and `error.type`) and opens its stack. A name that is identifier-shaped and at most 64 characters (`TypeError`, `pg.DatabaseError`, `E_TIMEOUT`) is kept; any other passes the censor of the `message` of an entry, so a name that is text is hidden when `message` is, in `name` and in `type` of an `Error` held under a key of your own as well. An `Error` whose `name` is not text is read as an `Error` named `Error`. A value written as a short identifier in a name is not found by its shape: put it in a field whose name `redactPaths` covers. A name longer than 16,384 characters is cut to that length, and the first line of `err.stack` keeps those 16,384 characters as written, so such a name is not hidden there.

```typescript
BymaxLoggerModule.forRoot({
  service: { name: 'api', version: '1.0.0' },
  errorOwnFields: 'safe',
  errorOwnFieldNames: ['orderId']
})
```

**Binary values.** A Buffer, typed array or `DataView` anywhere inside the record is written as its size (`"[Binary 42 bytes]"`), in both modes and under both redaction strategies. That includes an error `cause`, an `AggregateError` member, a thrown value that is not an `Error`, the message of a NestJS method such as `log`, and the failure report of a destination. Under `'names'`, so is one that the raw logger from `getRawLogger()` formats into the message with `%o`, `%O` or `%j`, takes as the message (with no `msgPrefix`) or is given in bindings, so is one that a `toJSON` or a getter there returns, and one passed as the merge object or as the bindings themselves is written as the field `binary`. `%s` is Pino's own formatting: a Buffer, alone or in an array, is written there as the text its bytes decode to. So is a Buffer given as the message to a logger that has a `msgPrefix`, because Pino joins the two into one string. With `%s`, `%d`, `%i` or `%f`, a typed array (other than a Buffer) whose bytes can no longer be read, because its memory was transferred or shrank, makes Pino throw a `TypeError` into the caller. **Known limit under `'paths'`:** the message, placeholders and child bindings of the raw logger are left to Pino's redact paths, which cannot copy a `Buffer`. Where a path makes Pino copy the object that holds one, as the default paths do, the call can throw a `TypeError` into the caller, and then no line is written; otherwise Pino writes the value as it writes it. A Buffer passed as the merge object or to `child()` is not refused: its bytes are written, one field for each. Convert the bytes before you pass them there. If you turn every redaction off (`shouldDisableDefaultRedact: true`, no `redactPaths`, and `errorOwnFields` not `'safe'`), nothing walks the record for redaction and a Buffer can be written the way Pino writes it, also one held in an object inside `err` such as `err.context.body`. With `maxStringLength` set, the record is still walked for that bound, so a Buffer in a record field is written as its size there, while one in a `%o` placeholder or in child bindings is not. To log bytes on purpose, convert first, for example `buffer.toString('base64')`.

Neither setting covers the `message`: Node writes the command line of a failed child process, arguments included, into it, and redaction matches key names, not text.

When an error's properties cannot be read (a Proxy whose `ownKeys` throws, a throwing getter), none are copied and the error node carries `_errorFieldsIncomplete: true`. An `Error` that cannot be read at all does not cost the record its `logKey`, `userId` or metadata: it is replaced by its sanitized form (`name` and `message`, with the same marker), or `{ type: 'SanitizeFailed' }` when even those are unreadable. Filter on those two to find such entries.

An `Error` nested in the metadata is written as its own enumerable fields, censored by name, with `type`, `message`, `stack`, `cause` and `errors` added, bounded like the root `err` and marked `_truncated` when cut. A string `cause` is logged like a `message`: do not put secrets in either. Whatever sits under a record-root key that has a serializer (`err`, or a key of `serializers`) reaches that serializer censored by name with its `Error`s still instances, and what a serializer returns is written as returned, so an `Error` in that output stays `{}`.

A request object logged as metadata (`{ req }`) is written as its `method`, its `url` without the query and with a credential path segment replaced, its `headers` (censored by name) and the peer's `remoteAddress`; the socket, the server and `rawHeaders` are left out. Under any other key, the value beside a sensitive name in a `rawHeaders` or `rawTrailers` array is censored, and the URL uses `http.secretPathSegments` like the access log. A `serializers.req` of your own replaces this; Pino runs it after the redaction walk, so it receives the walk's copy of the request (its own enumerable properties, with no `headers` accessor), not the original object. A value under `req` that is not a request is written as it is. `logger.child({ req })` binds the request as it is and does not serialize it: the credential values in it are censored, but the connection is written too, so log `{ req }` with the entry instead. A nested array inside a `rawHeaders` array is not a Node shape, and its pairs are not read.

## 🧵 Context Propagation

`LogContextService` holds an `AsyncLocalStorage` scope. Any entry emitted inside `logContext.run({ requestId }, callback)`, at any nesting depth, carries the scope's fields with no prop drilling. `applyAccessLog(app)` and `applyRequestIdMiddleware(consumer)` open the scope for each request; the full method list is in the API Reference.

### Inbound `x-request-id` and tenant header

The bundled `RequestIdMiddleware` does not trust the headers it reads. A request id or tenant id is accepted only when it is a string of **at most 256 characters** from `A-Z a-z 0-9 . _ : / + = -`. Anything else is replaced, never truncated or cleaned.

| Header                                    | Rejected value becomes                                                                                                             |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `x-request-id`                            | a fresh UUID, or none when `http.shouldGenerateRequestId` is `false` (an enclosing scope's `requestId`, if any, is then inherited) |
| the tenant header (`http.tenantIdHeader`) | no `tenantId` from the header; a tenant is never minted                                                                            |

**A `tenantId` read from the header is what the client asserted.** Any client can send any tenant in `x-tenant-id`; the 256-character rule keeps the value safe to write, not true. Do not use a header-derived `tenantId` to decide whose data an entry is about unless something in front of the application sets or overwrites the header. A host that authenticates its tenants has two options:

- `http: { tenantIdHeader: false }` reads no header, so no `tenantId` is taken from the request.
- `http: { tenantIdResolver: (req) => ... }` takes the tenant from what the host trusts, for example a value an earlier middleware set after verifying a token. When given, it is the only source (the header is not read even if the resolver answers nothing), its answer passes the same rule, and a resolver that throws gives no `tenantId`. The middleware runs before guards, so a tenant known only after authentication is set later with `LogContextService.set('tenantId', ...)`.

An accepted id is echoed on the response `x-request-id` header and written to every entry of the request, which is why the accepted set is narrow.

The same rule holds when you read entries back: the admin `tenantId` filter must come from your own authenticated session, never from a request or from this header (see [`BymaxLoggerAdminModule`](#bymaxloggeradminmodule)).

---

## 🔑 Log Key Convention

All structured log calls use the `MODULE_ACTION_RESULT` format (`USER_LOGIN_SUCCESS`, `PAYMENT_REFUND_PROCESSED`, `WEBHOOK_STRIPE_RECEIVED`). The regex is exported from `/shared` for CI validation:

```typescript
import { LOG_KEYS_CONVENTION_REGEX } from '@bymax-one/nest-logger/shared'

function assertValidLogKey(key: string) {
  if (!LOG_KEYS_CONVENTION_REGEX.test(key)) {
    throw new Error(`Invalid log key: "${key}". Expected MODULE_ACTION_RESULT format.`)
  }
}
```

The regex accepts `A-Z`, `0-9` and `_`, starts with a letter, and needs an underscore followed by a letter with at least two characters before it and one after (`AB_CD` and `USER_AUTH_FAILED` pass, `A_B` and `ab_cd` do not). It does not count words, so `PAY__FAIL` passes too. The library does not check the `logKey` you pass at run time, so enforce the convention in CI with this regex.

### Reserved keys

These are used by the library; do not reuse them in application code. All are exported as `RESERVED_LOG_KEYS` from `@bymax-one/nest-logger/shared`.

`LOGGER_BOOTSTRAP_OK` · `LOGGER_BOOTSTRAP_WARNING` · `LOGGER_SHUTDOWN_OK` · `HTTP_REQUEST_START` · `HTTP_REQUEST_SUCCESS` · `HTTP_REQUEST_REDIRECT` · `HTTP_REQUEST_CLIENT_ERROR` · `HTTP_REQUEST_SERVER_ERROR` · `HTTP_REQUEST_ABORTED` · `HTTP_REQUEST_COMPLETED` · `HTTP_EXCEPTION_HANDLED` · `HTTP_EXCEPTION_UNHANDLED` · `HTTP_UNEXPECTED_ERROR` · `HTTP_UNEXPECTED_ERROR_DROPPED` · `METHOD_EXECUTION` · `METHOD_SLOW_EXECUTION` · `LOGGER_DESTINATION_INIT_FAILED` · `LOGGER_DESTINATION_WRITE_FAILED` · `LOGGER_DESTINATION_SHUTDOWN_FAILED` · `LOGGER_DESTINATION_DROP_COUNT_INVALID` · `LOGGER_ENTRY_TRUNCATED` · `LOGGER_REDACTION_FAILED` · `LOGGER_OTEL_API_BROKEN`

`LOGGER_BOOTSTRAP_OK` (`info`) is written once, after every destination finished `onInit` and `onRegistryReady`. `LOGGER_SHUTDOWN_OK` (`info`, field `destinations`) is written when shutdown starts, before any `onShutdown`; its absence from a stream means the process was killed rather than shut down.

`HTTP_REQUEST_COMPLETED` is reserved but never emitted: the four status-specific terminal keys already carry the same `duration`. The reserved-but-unwritten set is exported as `RESERVED_LOG_KEYS_NOT_EMITTED`, and a test asserts that every other declared key has a writer in the source.

---

## 🧩 Custom Destinations

Implement `ILogDestination` to ship logs to any sink. `write` receives the entry already serialized as a newline-terminated JSON string, so a sink that forwards lines should buffer them as they arrive and parse only where a field is needed. The [destinations guide](./docs/guidelines/DESTINATIONS-IMPLEMENTATION-GUIDELINES.md) has further examples (database, rolling file, stream).

```typescript
import type { ILogDestination } from '@bymax-one/nest-logger'
import type { LogEntry } from '@bymax-one/nest-logger/shared'

export class LokiDestination implements ILogDestination {
  readonly name = 'loki'
  readonly minLevel = 'info' as const

  private readonly url: string
  private readonly headers: Record<string, string>
  private readonly labels: Record<string, string>
  // Serialized lines, not objects — `write` receives the payload already encoded.
  private buffer: string[] = []
  private flushTimer?: NodeJS.Timeout

  constructor(opts: {
    url: string
    username: string
    password: string
    labels: Record<string, string>
  }) {
    this.url = `${opts.url}/loki/api/v1/push`
    this.labels = opts.labels
    const credentials = Buffer.from(`${opts.username}:${opts.password}`).toString('base64')
    this.headers = {
      'Content-Type': 'application/json',
      Authorization: `Basic ${credentials}`
    }
  }

  async onInit(): Promise<void> {
    this.flushTimer = setInterval(() => void this.flush(), 5_000)
  }

  async onShutdown(): Promise<void> {
    clearInterval(this.flushTimer)
    await this.flush()
  }

  // `payload` already IS the serialized entry, newline-terminated. Buffer it as
  // it arrives; parse only where a field is genuinely needed, as `flush` does.
  write(payload: string): void {
    this.buffer.push(payload)
    if (this.buffer.length >= 100) void this.flush()
  }

  private async flush(): Promise<void> {
    if (this.buffer.length === 0) return
    const batch = this.buffer.splice(0)
    const body = JSON.stringify({
      streams: [
        {
          stream: this.labels,
          values: batch.map((line) => [
            // `time` is an ISO 8601 string — parse it to epoch ms, then scale to
            // the nanoseconds Loki expects. `BigInt(entry.time)` throws on an ISO string.
            String(BigInt(Date.parse((JSON.parse(line) as LogEntry).time)) * 1_000_000n),
            line.trimEnd()
          ])
        }
      ]
    })
    await fetch(this.url, { method: 'POST', headers: this.headers, body })
  }
}
```

Then pass it via `destinations`:

```typescript
BymaxLoggerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (cfg: ConfigService) => ({
    service: { name: cfg.getOrThrow('OTEL_SERVICE_NAME'), version: cfg.getOrThrow('RELEASE_SHA') },
    level: 'info',
    destinations: [
      new LokiDestination({
        url: cfg.getOrThrow('LOKI_URL'),
        username: cfg.getOrThrow('LOKI_USER'),
        password: cfg.getOrThrow('LOKI_PASSWORD'),
        labels: { service: cfg.getOrThrow('OTEL_SERVICE_NAME') }
      })
    ]
  })
})
```

### Destinations replace stdout

A non-empty `destinations` **replaces** `DefaultStdoutDestination`, so a file-only or socket-only deployment can turn structured stdout off. To keep stdout beside a custom sink, list it explicitly: `destinations: [new DefaultStdoutDestination(), new LokiDestination({ ... })]`.

`new DefaultStdoutDestination({ minLevel })` takes an optional minimum level; without one the module `level` applies. Its `name`, which `stderr` reports use, is `stdout-json`; `PrettyDevDestination` is named `pretty-dev`.

A sink you supply may be the only one the application has, so two guarantees cover its failure: a destination that fails `onInit` is reported as `LOGGER_DESTINATION_INIT_FAILED` on `stderr` (not through the logger, whose sinks just failed) and receives no entries, and if **every** destination fails to initialize, entries fall back to raw NDJSON on `stdout`. Adding `new PrettyDevDestination()` without the optional `pino-pretty` therefore costs colours and a line on stderr, never your logs.

### Choosing how the dev terminal renders

`PrettyDevDestination` buffers up to 1000 entries or 4 MiB before `onInit` finished (whichever comes first) and writes raw NDJSON past either, and its constructor takes `{ minLevel?, view? }`.

```typescript
// One line per entry, with the fields your project repeats on every line hidden.
new PrettyDevDestination({
  view: { singleLine: true, ignore: 'pid,hostname,service,deployment,event\\.name' }
})

// Message only, with the context pulled back into the line.
new PrettyDevDestination({
  view: { hideObject: true, messageFormat: '[{context}] {msg}' }
})
```

| Field           | Default                  | Notes                                                                        |
| --------------- | ------------------------ | ---------------------------------------------------------------------------- |
| `singleLine`    | `false`                  | The single biggest change to how a terminal reads                            |
| `ignore`        | `'pid,hostname,service'` | Display-only — what a real sink receives is untouched                        |
| `hideObject`    | `false`                  | Hides the record entirely; see the caveat below                              |
| `messageFormat` | —                        | e.g. `'[{context}] {msg}'`; how to keep one field visible under `hideObject` |
| `translateTime` | `'SYS:HH:MM:ss.l'`       | Or `false` for the raw timestamp                                             |
| `colorize`      | `true`                   | ANSI colour                                                                  |

- **`hideObject` hides fields from this destination only.** Other destinations still receive the complete entry. When pretty is your only destination nothing else holds the entry, because `destinations` replaces stdout; use `messageFormat` to pull a field back.
- **A dot in `ignore` means a nested path.** `event.name` is a literal top-level key, so it must be escaped (`'event\\.name'` in a TypeScript string) or nothing is hidden. `service` and `deployment` are real nested objects and need no escape.
- **`messageFormat` interpolates every placeholder except `{msg}` raw.** The library normalizes line separators and control characters in `msg` and the stack, never in metadata, so a newline in an interpolated field splits one entry into two and the second can read like a genuine record. Interpolate only fields your own code sets, never one carrying user input (`{tenantId}`, `{userId}`, a header).
- **`destination` is not exposed, by design.** The library owns where entries go; a redirected stream would route around the fan-out and the last-resort rescue.

The view type is exported as `PrettyViewOptions`. It is this library's own interface, so type-checking works without the optional peer installed. Entries emitted before `onInit` (while Nest instantiates providers) are buffered and then rendered in order; if the peer is missing, the bound is reached or the app shuts down first, they are written as raw NDJSON, never dropped.

---

## 🏗️ Architecture

```
HTTP Request
    │
    ▼
RequestIdMiddleware             ← runs first; opens the AsyncLocalStorage scope
    │                              { requestId, tenantId }
    ▼
HttpAccessLogMiddleware         ← emits HTTP_REQUEST_START in that scope and arms the
    │                              terminal entry on the response's 'close' event,
    │                              BEFORE guards, so a 401/403/429 is logged too
    ▼
Guards (consumer's auth)        ← may reject here; no interceptor ever runs
    │
    ▼
HttpLoggingInterceptor          ← records the thrown error for the terminal entry
    │
    ▼
Application Service
    │
    └── PinoLoggerService.info(logKey, message, userId?, metadata?)
              │
              ▼
         Pino logger
              │
         createTraceContextMixin()  ← per entry
              ├── ALS store      → { requestId, tenantId, userId }
              └── OTel span      → { traceId, spanId, traceFlags }
              │
              ▼
         name redactor           ← one recursive walk, any depth
              │
              ▼
    ┌─────────────────────────────┐
    │  DefaultStdoutDestination   │  ← default; replaced by `destinations`
    │  your ILogDestination(s)    │
    └─────────────────────────────┘
```

Providers are singletons: `AsyncLocalStorage` delivers per-request context without `Scope.REQUEST`. ALS context and the OTel span merge into one mixin in a fixed order (ALS first, then OTel, so an active span wins a conflict).

---

## 📮 Shipping to Loki and reading it back

The optional subpaths `@bymax-one/nest-logger/loki` and `@bymax-one/nest-logger/admin`, add Grafana Loki as a destination and a read-only way to query what it holds. Neither is imported by the main entry, and neither adds a dependency: both use the global `fetch`.

### `LokiDestination`

```typescript
import { BymaxLoggerModule } from '@bymax-one/nest-logger'
import { LokiDestination } from '@bymax-one/nest-logger/loki'

BymaxLoggerModule.forRoot({
  service: { name: 'api', version: '1.0.0' },
  destinations: [
    new LokiDestination({
      url: process.env.LOKI_URL ?? 'http://loki:3100',
      authorization: process.env.LOKI_AUTHORIZATION,
      labels: { service: 'api', deployment: 'production' }
    })
  ]
})
```

A listed destination **replaces** stdout, so keep stdout beside Loki by listing both, `destinations: [new DefaultStdoutDestination(), new LokiDestination({ ... })]`: a container runtime still collects the lines while the store is down. Entries are pushed in batches (`batchSize` 100, `flushIntervalMs` 5000, `bufferLimit` 10000, `timeoutMs` 10000, `shutdownTimeoutMs` 5000) to `<url>/loki/api/v1/push` (`url` carries no user info, query or fragment); the shutdown hook tries to flush what is held within `shutdownTimeoutMs`. Each of these is a positive integer of at most 2147483647; anything else is refused when the destination is built, and so is a `batchSize` larger than `bufferLimit` (a batch that large could never fill).

- **Labels are low cardinality by construction**: `service_name`, `deployment_environment` and `level`, named by `LOKI_SERVICE_LABEL`, `LOKI_DEPLOYMENT_LABEL` and `LOKI_LEVEL_LABEL` from `/shared` (`LOKI_STREAM_LABELS` lists them). A line with no level, or with one that is not `fatal`, `error`, `warn`, `info`, `debug` or `trace`, is labelled `unknown` (`LOKI_LEVEL_UNKNOWN`) and a line that is not a JSON object `unparsed` (`LOKI_LEVEL_UNPARSED`). Everything else stays in the line.
- **A failing Loki never reaches the application.** A 5xx, a 408, a 429, a redirect (which is not followed) or a network failure re-queues the batch, and a full batch does not trigger another push until `flushIntervalMs` has passed (a fixed interval, with no growing backoff); any other 4xx drops it. `bufferLimit` counts entries, not bytes; past it the oldest entry held is dropped; the [`destinationQueue` bound](#destinationqueue-options), if reached first, drops the new entry instead. Each entry `LokiDestination` itself drops is counted (`droppedTotal()`, exposed as `bymax_logger_destination_dropped_total`, see [Metrics](#metrics)) and the first one writes one `LOGGER_LOKI_DROPPED` line to stdout without any entry content, and a drop after a successful push writes it again. The credential is never logged.
- **`authorization` is checked at construction.** The space, tab, carriage return and line feed at its ends are dropped, as `fetch` does. A control character (the tab excepted) or a character above U+00FF inside it throws `LokiDestination option "authorization" ...`, naming the option and never the value, because `fetch` refuses such a header and every push would fail.
- **Use `https:` outside a trusted network.** An `http:` URL is accepted with `authorization` set, and the header then travels in clear text. The same holds for `storeUrl` of the admin module.
- **Redaction applies first.** The destination receives the line the logger already redacted. Entries sent to Loki through an OpenTelemetry exporter instead do not pass through this destination: in a measured OTLP push the level was structured metadata, not a stream label, and the service label was `service_name`.
- Options: `LokiDestinationOptions`; a replacement transport is typed `LokiFetch`.

### `BymaxLoggerAdminModule`

```typescript
import { Module } from '@nestjs/common'
import { BymaxLoggerAdminModule } from '@bymax-one/nest-logger/admin'

@Module({
  imports: [
    BymaxLoggerAdminModule.forRoot({
      storeUrl: process.env.LOKI_URL,
      authorization: process.env.LOKI_AUTHORIZATION,
      selector: { service_name: 'api' }
    })
  ]
})
export class AdminLogsModule {}
```

`forRootAsync` takes a factory (`BymaxLoggerAdminModuleAsyncOptions`); the options are provided under `BYMAX_LOGGER_ADMIN_OPTIONS`. The module registers **services only**: no controller, no route, no guard. The routes and the authorization that protects them belong to your application.

> [!WARNING]
> `LogQueryService` returns your logs. Wire it behind your own authentication and authorization; a route that exposes it without a guard publishes the logs of the service.

`LogQueryService` methods:

| Method                         | Returns                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `queryEntries(params)`         | `LogQueryPage`: `{ entries, nextCursor }`, newest first                             |
| `countByLevel(params)`         | `LogLevelCounts`: `{ counts, total, unindexed, isComplete }`                        |
| `countByLevelOverTime(params)` | `LogLevelSeries`: `{ stepMs, buckets, unindexed, isComplete }`, one bucket per step |
| `countByEvent(params)`         | `LogEventCounts`: `{ events, total, others, dropped, isComplete }`                  |
| `listFacets(window)`           | `LogFacets`: `{ services, levels, errorTypes, isComplete }` of the window           |
| `describeConfig()`             | `LogQueryConfig`: the bounds, the declared retention and whether the store answers  |

`describeLoggingPolicy(loggerOptions)`, a plain function of the same subpath, says what the logger options redact (key names and `redactPaths`) and which paths HTTP logging leaves out. It reads the options only.

#### Module options

| Option             | Default               | Bound                                                                 |
| ------------------ | --------------------- | --------------------------------------------------------------------- |
| `storeUrl`         | none (not configured) | an `http` or `https` URL without user info, query or fragment         |
| `authorization`    | none                  | sent as the `Authorization` header, never returned                    |
| `selector`         | `{}`                  | label matchers appended to every query, so a host can pin the service |
| `maxWindowMs`      | 7 days                | 1000 ms (the smallest `stepMs`) to 7 days                             |
| `maxLimit`         | 500                   | at most 1000; the default page is 100                                 |
| `timeoutMs`        | 10000                 | at most 120000                                                        |
| `maxResponseBytes` | 8 MiB                 | at most 64 MiB; a larger answer is abandoned                          |
| `retentionHours`   | none (`null`)         | what the store keeps, as you know it; only reported, at most 87600    |
| `eventNameField`   | `'event.name'`        | the line member read as the event name; `false` turns event names off |
| `fetch`            | the global `fetch`    | a replacement transport, typed `LogQueryFetch`                        |
| `isGlobal`         | `false`               | registers the module as global                                        |

#### Query parameters

`from` and `to` (a `Date` or epoch milliseconds, half-open) and `signal` are read by every method that takes a window. `queryEntries` and `countByLevel` also take:

| Parameter   | Matches                                                                |
| ----------- | ---------------------------------------------------------------------- |
| `services`  | the stream label `service_name`, any of up to 32 values                |
| `contains`  | lines holding the text, whatever its case; not a pattern               |
| `traceId`   | the `trace_id` member of a line: exactly 32 lowercase hex characters   |
| `requestId` | the `requestId` member of a line                                       |
| `errorType` | the error class name: `error.type`, or `err.type` in the default shape |

`tenantId` is one more filter of the same kind, on the `tenantId` member of a line (a value of the same bounds). **Pass it from your own session, never from a request.** The module has no notion of who is asking: a route that copies `tenantId` from a query string lets the caller read another tenant's counts, so the host sets it from the identity it has already authenticated.

`queryEntries` alone takes `levels` (the stream label, up to 32), `limit` and `cursor`. A value is 1 to 256 characters with no control character, and reaches the query only inside an escaped string: there is no query language to pass through. `traceId` filters on the member named `trace_id`, so the logger must write it under that name (`otel.fieldFormat: 'snake_case'`).

#### Results

An entry is typed: `timestampNs` (the store's nanoseconds, as text, since a number of that size is not safe in a double), `time` (ISO 8601), `level`, `msg`, `service`, `isLevelIndexed`, and, when the line carries them, `deployment`, `context`, `trace_id`, `span_id`, `trace_flags`, `requestId`, `method`, `url`, `statusCode`, `duration`, `ip`, `userAgent`, `errorType`, `errorMessage` and `event` (see Event names). A member with no place above is left out. A line that is not a JSON object is returned whole as `msg`.

##### Counts over time

`countByLevelOverTime` takes the same window and filters as `countByLevel` plus `stepMs`, and answers with one range query (`sum by (level) (count_over_time(...))`). `stepMs` is a whole number that divides the window, within `maxBuckets` and `minStepMs` of `describeConfig`; anything else is refused. A bucket is `{ start, counts }`, `start` in epoch milliseconds, and covers `[start, start + stepMs)`. Every bucket lists every level seen in any bucket, zero where nothing was written, so the buckets of a window sum, level by level, to what `countByLevel` returns for it. Lines in streams with no level label are counted apart in `unindexed`, never folded into a level. The buckets are exact for stamps at millisecond resolution, which is all this logger writes. A stamp inside a millisecond may differ from `countByLevel` by one at the two ends of the window: lost from the last bucket, or counted in bucket 0 from just before `from`. The store causes this and one range query cannot avoid it: Loki's query frontend rounds the start and end of a range query down to a multiple of the step in milliseconds (`step_align.go`), and a LogQL `offset` or range cannot be shorter than a millisecond (`model.ParseDuration` has no smaller unit). If a writer that stamps in nanoseconds ever matters, the upgrade is two instant queries for the edge buckets plus a range query over the inner ones. `isComplete: false` means the store limited the series, so the numbers are a floor.

`countByLevel` counts entries per level label; `unindexed` counts the ones in streams with no level label, which a `levels` filter cannot reach. `isComplete: false` means the store limited the scan, so the numbers are a floor. `errorTypes` are the class names found in the window's lines, under the `selector`.

##### Event names

The logger already writes a structured event name, as `event.name`, on every entry that has a `logKey`, so **no second field exists**: the admin option `eventNameField` names the member read, `'event.name'` by default. `queryEntries` returns it as `event` on an entry whose line carries a valid name and leaves the key out otherwise (never `null`). A name is lowercase letters, digits and `_`, in dot-separated groups; a line whose member is anything else carries no `event`.

`countByEvent` takes the filters of `countByLevel` plus `limit` and answers with the most frequent names: `events` (`{ event, count }`, most frequent first, ties by name), `total` (entries with a valid name), `others` (those of names past the limit) and `dropped` (entries that have a name but not a valid one). It parses every line of the window, so it costs more than `countByLevel`; with `eventNameField: false` it throws `LogEventNamesNotEnabledException` (`logger.not_configured`, 503).

The cursor is opaque: pass `nextCursor` back as it came. Instead of only asking for entries strictly before the last one, it also records how many entries of that instant were given, so a page boundary that falls inside entries with the same timestamp neither repeats nor skips one. A timestamp holding more than twice `maxLimit` entries is refused.

#### A controller behind your guard

```typescript
import { CanActivate, Controller, Get, Query, UseGuards } from '@nestjs/common'
import { LogQueryPage, LogQueryService } from '@bymax-one/nest-logger/admin'

// Yours: the module has no authentication of its own. This one refuses everyone.
class AdminGuard implements CanActivate {
  canActivate(): boolean {
    return false
  }
}

@Controller('admin/logs')
@UseGuards(AdminGuard)
export class LogsController {
  constructor(private readonly logs: LogQueryService) {}

  @Get()
  entries(@Query('cursor') cursor?: string): Promise<LogQueryPage> {
    const to = Date.now()
    return this.logs.queryEntries({
      from: to - 3_600_000,
      to,
      ...(cursor === undefined ? {} : { cursor })
    })
  }
}
```

#### What it does not do

It does not authenticate or authorize, does not write to or delete from the store, has no query language, and serves no route.

#### Security model

**Every number a caller sets is bounded**, and a value past its bound is refused, not clamped.

**Read-only by construction.** The only requests the surface can make are `GET` of `/loki/api/v1/query`, `/loki/api/v1/query_range`, `/loki/api/v1/labels`, `/loki/api/v1/label/service_name/values` and `/loki/api/v1/label/level/values`; `pnpm check:admin-readonly` and `pnpm check:admin-types` fail the build if code or a type says otherwise. The store URL comes from the options only, and a redirect from the store is not followed.

**Client addresses are masked.** The last group of `ip` is replaced (`203.0.113.x`, `2001:db8::x`; an IPv6 address therefore keeps its other seven groups), a port or brackets kept; a forwarded list is masked entry by entry, and a value that is not an address becomes `x`. The `url` of an entry loses its query, fragment and user info. The store keeps what the logger wrote. **Not masked**: an address or a credential written as free text inside `msg` or `errorMessage`, and `userAgent`.

> [!WARNING]
> Entries carry personal data of the people who used your service (identifiers, user agents, messages your code wrote). Sending them off your network, or showing them to more people than the store already does, is a decision with legal weight where you operate.

| Code                       | Status | When                                                             |
| -------------------------- | :----: | ---------------------------------------------------------------- |
| `logger.store_unavailable` |  503   | The store cannot be reached, answers an error or exceeds a bound |
| `logger.invalid_query`     |  400   | A parameter is malformed or the cursor is wrong                  |
| `logger.limit_exceeded`    |  400   | A parameter is over its bound                                    |
| `logger.not_configured`    |  503   | The module has no `storeUrl`                                     |

Each is an `HttpException` (`LogStoreUnavailableException`, `InvalidLogQueryException`, `LogQueryLimitExceededException`, `LogStoreNotConfiguredException`, all `LogQueryException`) whose body is `{ code, message, details? }`; `details` names the parameter, never its value. The codes are `LOG_QUERY_ERROR_CODES` (`LogQueryErrorCode`) and `LogQueryErrorDetails` types the details. Options that are out of range throw `InvalidLoggerAdminOptionError` at startup.

`LogEventNamesNotEnabledException` is a `LogQueryException` too.

Types: `BymaxLoggerAdminModuleOptions`, `ResolvedLoggerAdminOptions`, `LogQueryFetch`, `LogQueryParams`, `LogCountParams`, `LogWindowParams`, `LogOverTimeParams`, `LogEventParams`, `LogQueryTime`, `LogQueryEntry`, `LogQueryPage`, `LogLevelCounts`, `LogLevelBucket`, `LogLevelSeries`, `LogEventCount`, `LogEventCounts`, `LogFacets`, `LogQueryConfig`, `LoggingPolicy`.

---

## 🧭 Reports from the browser

The optional subpath `@bymax-one/nest-logger/ingest` takes what a browser application reports (errors, responses that do not match the contract, web vitals) and writes it through your logger, so it is redacted, bounded and delivered like any other entry. It adds no dependency.

```typescript
import { Module } from '@nestjs/common'
import { BymaxLoggerModule } from '@bymax-one/nest-logger'
import { BymaxLoggerIngestModule } from '@bymax-one/nest-logger/ingest'

@Module({
  imports: [
    BymaxLoggerModule.forRoot({ service: { name: 'api', version: '1.0.0' } }),
    BymaxLoggerIngestModule.forRoot({ controller: true })
  ]
})
export class AppModule {}
```

`BymaxLoggerModule` must be registered globally (its default). Without `controller: true` no route is mounted and you call `BrowserIngestService` from your own.

> [!WARNING]
> The mounted route is **anonymous**: it is rate limited, not authenticated. Anyone who can reach it can write entries that look like reports of your application. To tie reports to a signed-in user, keep `controller` off and put your own controller and guard in front of the service.

### The route

`POST /client-reports` (`path` changes it; a global prefix applies, a version does not). It reads `application/json` or `text/plain`, so `navigator.sendBeacon` needs no preflight. It answers with a status and no body:

| Status | Outcome                  | When                                                      |
| :----: | ------------------------ | --------------------------------------------------------- |
|  204   | `accepted`               | The batch is valid; single reports may still be dropped   |
|  400   | `invalid`                | Not the schema: an unknown key, a wrong type, a bad value |
|  403   | `origin_refused`         | `Origin` or `Sec-Fetch-Site` refused; body is not read    |
|  413   | `too_large`              | Over `maxBodyBytes`, or parsed with no size to check      |
|  415   | `unsupported_media_type` | Another content type                                      |
|  429   | `rate_limited`           | The limiter refused; `Retry-After` says how long          |

An origin listed in `allowedOrigins` is accepted even when the browser says `cross-site`; the CORS headers such a frontend may need are your application's. Without the list, a sent `Origin` must name the `Host`; a `cross-site` or `none` request is refused.

The route writes no access entry, matched without regard to case or to a trailing slash, as Express routes by default; with case-sensitive or strict routing, a `POST` that differs only in those is a 404 with no access entry. When your application parses bodies before the route (the default of NestJS for `application/json`), that parser's limit and errors apply first, and a parsed body that came compressed or with no `Content-Length` is answered 413, since its size cannot be checked.

Mounting the route twice with different paths stops the application at boot.

A batch is `{ v: 1, release, app?, reports: ClientReport[] }`; the types are `ClientReportBatch`, `ClientErrorReport`, `ClientContractViolationReport` and `ClientWebVitalReport` from `/shared`.

### Options

| Option                       | Default                          | Bound                                                                   |
| ---------------------------- | -------------------------------- | ----------------------------------------------------------------------- |
| `controller`                 | `false`                          | mounts the route                                                        |
| `path`                       | `client-reports`                 | literal segments                                                        |
| `allowedOrigins`             | the origin naming its `Host`     | exact origins, such as `https://app.example.com`                        |
| `maxBodyBytes`               | 65536                            | 1024 to 262144                                                          |
| `maxReportsPerBatch`         | 20                               | 1 to 50                                                                 |
| `sampleRates`                | errors 1, contract 1, vitals 0.1 | 0 to 1 per kind                                                         |
| `rateLimit.batchesPerMinute` | 12                               | per client, 1 to 600                                                    |
| `rateLimit.reportsPerMinute` | 60                               | per client, `maxReportsPerBatch` to 6000                                |
| `maxReportsPerSecond`        | 50                               | the whole process, 1 to 10000; keep it at or above `maxReportsPerBatch` |
| `duplicateWindowSeconds`     | 60                               | 0 to 3600; 0 keeps every repeat                                         |
| `maxDuplicatesPerWindow`     | 3                                | 1 to 1000 of one error per client                                       |
| `limiter`                    | in memory                        | an `IBrowserIngestLimiter`, to share budgets between processes          |
| `clientKeySecret`            | random per process               | at least 16 bytes; required with `limiter`                              |
| `random`                     | `Math.random`                    | the source of the sampling                                              |
| `isGlobal`                   | `false`                          | registers the module as global                                          |

`forRootAsync` (`BymaxLoggerIngestModuleAsyncOptions`) takes a factory; `controller`, `path` and `isGlobal` are decided before it runs. An option of `BymaxLoggerIngestModuleOptions` that is not acceptable throws `InvalidLoggerIngestOptionError`.

A client is the address your framework reports (for IPv6, its /64), hashed with `clientKeySecret`; the address is never logged. **Behind a proxy, set `trust proxy`**, or every browser shares one budget. If the proxy rewrites `Host`, set `allowedOrigins`.

### What is logged

| Log key                     | Level         | Message                                              |
| --------------------------- | ------------- | ---------------------------------------------------- |
| `BROWSER_ERROR_REPORTED`    | error or warn | `Browser error reported` (warn when handled)         |
| `BROWSER_CONTRACT_VIOLATED` | warn          | `Browser reported a response outside its contract`   |
| `BROWSER_VITAL_MEASURED`    | info          | `Browser web vital measured`                         |
| `BROWSER_INGEST_REFUSED`    | warn          | `Browser report batch refused`, at most one a second |

Messages and keys are constants. Text from the browser appears only as values under `browser`, on one line (a stack keeps its lines), with bearer tokens, JSON Web Tokens and URL queries and fragments replaced by the censor. **This is not a guarantee that no secret or personal data arrives**: an error message is free text. A JSON Web Token is recognised on the page by a header that starts `eyJ`, so one that does not is missed there, and the server still finds it by decoding the header unless the page cut it. The server's own blind spot is a header that spells `alg` with an escape sequence and does not start with `eyJ`: neither reads it. When the page cuts a text, it also censors the dotted run the cut leaves at the end, which can take a file name with it. An identifier that does not pass its rule is left out.

`userId` and `tenantId` are the ones of `caller`, and absent without one. Those of the request context, such as a tenant taken from `x-tenant-id`, are not written on these entries.

A report older than 24 hours or more than 5 minutes in the future is dropped (`stale`). A report then passes sampling, the repeat check and the ceiling of the process (`overloaded`), in that order.

### Using the service directly

`BrowserIngestService.ingest(input)` takes a `BrowserIngestInput` (with `client: BrowserIngestClient`, and `caller?: BrowserIngestCaller` with the `userId` and `tenantId` from **your** session) and returns a `BrowserIngestResult`; `toHttpAnswer` turns it into the status and headers. It refuses and drops rather than throw. `admit` and `receive` are its two halves, for a route that reads the body only after the headers pass (`BrowserIngestAdmission` passes between them). `BrowserIngestController` is the mounted route. `BrowserIngestConfigReader.describeConfig()` returns a `BrowserIngestConfigView`, the limits in force with no secret.

`body` is what your application read. NestJS parses no `text/plain` body, the one `navigator.sendBeacon` sends, so without a text parser (`app.useBodyParser('text')`) such a batch is `invalid`.

```typescript
import { Controller, Post, Req, Res } from '@nestjs/common'
import { BrowserIngestService, toHttpAnswer } from '@bymax-one/nest-logger/ingest'
import type { Request, Response } from 'express'

@Controller('reports')
export class ReportsController {
  constructor(private readonly ingest: BrowserIngestService) {}

  // Put your guard here, and pass the user and tenant it verified as `caller`.
  @Post()
  async receive(@Req() req: Request, @Res() res: Response): Promise<void> {
    const result = await this.ingest.ingest({
      body: req.body,
      // The length of a compressed request is not the size of its parsed body.
      bodyBytes: req.headers['content-encoding']
        ? Number.NaN
        : Number(req.headers['content-length']),
      contentType: req.headers['content-type'],
      client: {
        ip: req.ip ?? '',
        userAgent: req.headers['user-agent'],
        origin: req.headers.origin,
        secFetchSite: req.headers['sec-fetch-site'] as string | undefined,
        host: req.host
      }
    })
    const { status, headers } = toHttpAnswer(result)
    res.status(status).set(headers).end()
  }
}
```

Also exported: `IBrowserIngestLimiter` with `BrowserIngestLimitRequest` and `BrowserIngestLimitDecision`, `BrowserIngestOutcome` and `BROWSER_INGEST_OUTCOMES`.

### In the page

`@bymax-one/nest-logger/browser` is the client of the route above. It has no dependency, imports nothing from Node and from NestJS, and weighs 2,300 B minified and brotli-compressed, above the 2 KB target. The checks that keep a malformed report from getting its whole batch refused stay, because the page never resends a refused batch.

```typescript
import { createBrowserReporter } from '@bymax-one/nest-logger/browser'

const reporter = createBrowserReporter({
  endpoint: '/client-reports',
  release: '2.4.0',
  getRoute: () => '/orders/:id'
})

reporter.captureGlobalErrors()
reporter.reportError(new Error('checkout failed'), { handled: true })
reporter.reportContractViolation({
  method: 'GET',
  endpoint: '/orders/:id',
  problem: 'missing_field',
  status: 200,
  pointer: '/items/0/price'
})
reporter.reportWebVital({ name: 'LCP', value: 2300, navigationType: 'navigate' })
```

`endpoint` is a path on your own origin, with your global prefix if you set one. `getRoute` answers the **template** of the page (`/orders/:id`), never its address: anything after a `?` or a `#` is removed from it, and a route that does not start with `/` is sent as `/`. `captureGlobalErrors()` listens for `error` and `unhandledrejection` and returns the function that stops it.

| Option            | Default | Meaning                                                                               |
| ----------------- | ------- | ------------------------------------------------------------------------------------- |
| `app`             | none    | the name of the front end, 1 to 64 of `A-Za-z0-9._+-`                                 |
| `sampleRates`     | all `1` | a rate from 0 to 1 per kind, decided in the page                                      |
| `maxQueue`        | 50      | reports held, a positive safe integer; the oldest goes first                          |
| `maxBatch`        | 20      | reports in one request, a positive safe integer (keep it within what the route takes) |
| `maxBodyBytes`    | 60000   | a request is split before it passes this, a positive safe integer of UTF-8 bytes      |
| `flushIntervalMs` | 5000    | how long a report waits for company, above 0 and at most 2147483647                   |

A request carries `keepalive` and `credentials: 'same-origin'`. When the page is hidden (`visibilitychange` or `pagehide`) the queue is sent with `navigator.sendBeacon` as `text/plain`, which needs no preflight; a beacon the browser does not take falls back to `fetch`. A `429` or a `5xx` is tried again after a backoff that grows with each failure, and not before `Retry-After`, even when the page is hidden (a hidden page still sends at once what only its own backoff holds); any other refusal drops the batch.

What is cleaned in the page, in this order: control characters are removed, bearer tokens, JSON Web Tokens and URL queries are replaced by `[REDACTED]`, then the text is cut to the length the route accepts. The page replaces everything from any `?` or `#` to the end of the word. The server is narrower: it replaces a query or fragment only when something follows the first `?` or `#` and either a `/` comes before it or a `=` follows it, so `/pay?token=1` and `?a=b` are cut there and a question in prose is not. The server scrubs again for the same three kinds of secret and is the guarantee for what they cover; the page's scrub is defence in depth, so a bearer token, JSON Web Token or URL query the page misses is still caught on the server. A secret of any other shape is in neither. An identifier or text that cannot be made valid is left out, and a report that cannot be made valid is dropped rather than sent: the route refuses a whole batch for one bad field and the page never sends it a second time.

The route applies a sampling of its own, so a `sampleRates` entry below `1` in the page **multiplies** with the route's: for `web_vital`, `0.5` in the page and `0.1` on the server keep one vital in twenty.

The types are `BrowserReporter`, `BrowserReporterOptions`, `BrowserErrorContext`, `BrowserContractViolationInput` and `BrowserWebVitalInput`.

**Known limits.**

- A batch that is dropped (a `4xx`, a queue that overflowed, a page closed before it flushed) is dropped silently. There is no hook for it in this version.
- Beacons and `keepalive` requests share a quota of 64 KiB for the page, and the browser decides when it is spent; `maxBodyBytes` stays under it.
- The helper is tested with a stubbed page and a real server, and was not run in a real browser.
- It reports from one tab. Two tabs of a page are two reporters, each with its own budget on the server.

To tie reports to a signed-in user, keep `controller` off, mount your own controller behind your own guard and call `BrowserIngestService` from it with the `caller` that guard verified (the example above), then give the page that controller's path as `endpoint`. NestJS parses `application/json` for you, and a body-parser limit lower than the helper's `maxBodyBytes` makes a batch a `413`; for the beacon's `text/plain`, add `app.useBodyParser('text')`.

---

## 📊 Metrics and health

The `@bymax-one/nest-logger/observability` subpath publishes what the logger counts as Prometheus counters and as a readiness check, for an application that runs `@bymax-one/nest-core`. It needs the optional peers `@bymax-one/nest-core` (`^1.8.0`) and `@prometheus-io/client` (`^0.16.1`); the main entry imports neither, and nothing is created unless you import the subpath.

```typescript
import { Module } from '@nestjs/common'
import { BymaxLoggerModule } from '@bymax-one/nest-logger'
import { BymaxLoggerObservabilityModule } from '@bymax-one/nest-logger/observability'

@Module({
  imports: [
    BymaxLoggerModule.forRoot({ service: { name: 'api', version: '1.0.0' } }),
    BymaxLoggerObservabilityModule
  ]
})
export class AppModule {}
```

`BymaxLoggerObservabilityModule` provides `LoggerMetricsContributor` and `LoggerHealthIndicator`, which `@bymax-one/nest-core` finds by their markers: the contributor is called once at bootstrap with the registry the scrape endpoint serves, and the indicator is listed in the readiness response under the name `logger` (`LOGGER_HEALTH_INDICATOR_NAME`). With `isGlobal: false` on `BymaxLoggerModule` the token is visible only to the modules that import it, so do not import `BymaxLoggerObservabilityModule`: list `LoggerMetricsContributor` and `LoggerHealthIndicator` in the `providers` of a module of yours that imports the same `forRoot` result.

### Metrics

| Name                                     | Type    | Labels                                                     | Meaning                                                                                                                              |
| ---------------------------------------- | ------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `bymax_logger_entries_truncated_total`   | counter | `reason`: `max_entry_size`, `max_string_length`            | Fields of a log entry cut or replaced for a size bound; one field counts once (see `truncatedTotal`)                                 |
| `bymax_logger_destination_errors_total`  | counter | none                                                       | Writes to a log destination that threw or rejected; an entry dropped for want of queue room is not one                               |
| `bymax_logger_destination_dropped_total` | counter | none                                                       | Entries a destination dropped, over its buffer or refused by its store; only a destination that defines `droppedTotal()` contributes |
| `bymax_logger_browser_batches_total`     | counter | `outcome`: the values of `BROWSER_INGEST_OUTCOMES`         | Batches of the [browser ingest](#-reports-from-the-browser)                                                                          |
| `bymax_logger_browser_reports_total`     | counter | `kind`; `outcome`: the values of `BROWSER_REPORT_OUTCOMES` | Reports of accepted batches                                                                                                          |
| `bymax_logger_browser_web_vitals_total`  | counter | `name`; `rating`: the values of `WEB_VITAL_RATINGS`        | Web vitals received, before sampling                                                                                                 |

The counters read the logger's own counts at scrape time, so a log call costs no more than before and each scrape adds the growth since the previous one. Both `reason` series exist from the first scrape, at zero. The label values are a closed set; no destination name, field name or message is ever a label.

### Health

`LoggerHealthIndicator` is `up` when at least one log destination finished its `onInit` healthy, so an entry can still be delivered, and `down` when none did, which is also the state before the first has finished. Its details carry counts only: `destinations`, `failedInit` and `writeFailing`. The check reads the state the logger already keeps; it sends nothing to a destination and cannot wait on one. It reports `down` and leaves what the readiness response does with that to `@bymax-one/nest-core`. It needs `LOGGER_OBSERVABILITY_TOKEN`, so `BymaxLoggerModule` must be resolvable from the module that provides it; if it is not, Nest fails at startup on the unresolved dependency.

---

## 🧾 Capabilities

`@bymax-one/nest-core` can publish which features of an application are on, when its capability registry is enabled. `BymaxLoggerModule` registers `LoggerCapabilitiesContributor`, which describes this package to that registry. Nothing is required of you: with the registry off it never runs, and this package does not import nest-core, because it restates the contract (`ILoggerCapabilityContribution`, `ILoggerCapabilityEntry`) and the marker key core scans for.

The set of names is fixed, `BYMAX_LOGGER_CAPABILITIES`, and every name is always listed. Only `logger.ingest` may appear in the public document, whether it is on or off. The others are visible to the application's own code only.

| Name                  | On when                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `logger`              | Always                                                                                                     |
| `logger.http`         | `http.isEnabled` is true                                                                                   |
| `logger.exceptions`   | `forRoot` registered the catch-all exception filter (`http` on, `shouldCaptureExceptions` on)              |
| `logger.otel`         | `otel.shouldAutoInjectTraceContext` is true (the default)                                                  |
| `logger.destinations` | The application supplied at least one destination of its own                                               |
| `logger.ingest`       | `BymaxLoggerIngestModule` is imported (public)                                                             |
| `logger.admin`        | `BymaxLoggerAdminModule` is imported                                                                       |
| `logger.metrics`      | `BymaxLoggerObservabilityModule` is imported, or `LoggerMetricsContributor` is listed in a module of yours |

The contribution carries names, booleans, the package name and its version, and no option value. A name is a constant, never built from configuration. `logger.exceptions` follows what is registered, not the options: `forRootAsync` does not register the catch-all filter, and a filter you register yourself is not seen, so in both cases the entry reads false.

---

## 🔐 Security Model

A logger sees every payload the application handles, so the security posture is about what **never** reaches the sink, and about a sink failure never reaching the application.

### Redaction by default

The library censors **71 sensitive field names** wherever they appear in a record: down to 100 levels of nesting, inside arrays and inside class instances. Past that ceiling a nested object is dropped rather than emitted, so the limit cannot become a leak.

| Category                  | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP auth headers         | `authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Passwords                 | `password`, `passwordHash`, `passwordConfirm`, `newPassword`, `oldPassword`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Tokens                    | `token`, `accessToken`, `refreshToken`, `idToken`, `apiKey`, `apiSecret`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| MFA                       | `mfaSecret`, `mfaRecoveryCodes`, `totpSecret`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Generic secrets           | `secret`, `clientSecret`, `signingSecret`, `privateKey`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Payment / PCI DSS         | `cardNumber`, `cardCvv`, `cvv`, `cvc`, `cardExpiry`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Personal documents (LGPD) | `cpf`, `cnpj`, `rg`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Conservative PII          | `email`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Other spellings           | `access_token`, `refresh_token`, `id_token`, `api_key`, `apikey`, `api_secret`, `client_secret`, `signing_secret`, `private_key`, `secret_key`, `secretKey`, `access-token`, `refresh-token`, `id-token`, `api-key`, `client-secret`, `private-key`, `proxy-authorization`, `session_token`, `sessionToken`, `sessiontoken`, `session-token`, `x-csrf-token`, `x-xsrf-token`, `csrf_token`, `csrfToken`, `csrf-token`, `password_hash`, `new_password`, `old_password`, `currentPassword`, `confirmPassword`, `passwd`, `x-access-token`, `x-amz-security-token`, `x-vault-token`, `x-goog-api-key`, `private-token`, `authToken` |
| HTTP headers (absolute)   | `req.headers.authorization`, `req.headers.cookie`, `req.headers["x-api-key"]`, `req.headers["x-auth-token"]`, `res.headers["set-cookie"]` — retained for the legacy `'paths'` strategy; the by-name row above already covers these shapes and every other                                                                                                                                                                                                                                                                                                                                                                         |

Redaction is one **recursive, snapshotting walk**: a value is censored when its key name is in the set, wherever it sits. A name and a key are compared in one folded form: the case, every character that is not a letter or a digit (the separators `_`, `.` and `-` and every other dash, mark and punctuation), white space, control and zero-width characters, combining marks, the compatibility forms Unicode defines, the negative circled and squared letters and the regional indicators (read as their Latin letter), a symbol that is not ASCII and is no letter or currency sign (read as a character that stands for nothing, one or two characters of a name) and a list of letters drawn like a Latin one are read through, so `apiKey` also hides `api_key`, `API-KEY`, `api\u200bKey` and `\u0430piKey`. A letter that is not ASCII and that the list does not read as one Latin letter can stand for one or two characters of a name, so a key that has one may be hidden although it does not spell that name (`autһorization` is hidden by `authorization`). The keys the entry owns are compared exactly after folding, so a caller field is never dropped for a letter the folding does not read. A key that spells a configured name another way is the same name, so a field whose name only differs in those ways is hidden too. A `redactPaths` entry is at most 256 characters (a longer one is refused at startup by option name, without its value). Under `redactStrategy: 'paths'` the paths are matched exactly by `@pinojs/redact`: literally, with no folding of case, separators or look-alikes. Nothing the caller passed is mutated, and every value is read once and pinned into a fresh structure, so what reaches the sink is what was inspected even when the payload carries accessors or a `toJSON` that could answer differently on a second read. A value with a `toJSON` is inspected through that method's output; when the source object itself carries a sensitive key, the method is not trusted and the whole value is censored, because a method could rename what it exposes. `DEFAULT_REDACT_PATHS` is still exported at full fidelity, and `redactStrategy: 'paths'` feeds it to `@pinojs/redact` for anyone depending on exact path semantics, with a four-level ceiling and a much higher cost.

> [!NOTE]
> A bare `sessionId`, `session_id` or `session-id` is **not** on the list: many applications carry one as a correlation key, and a name cannot be switched off one at a time. A session id that is itself a bearer credential in your system must be added to your own `redactPaths` (`redactPaths: ['sessionId']` censors it at any depth under the default strategy).

> [!WARNING]
> Redaction matches **key names**. A secret under a name you have not declared sensitive is emitted: `logger.info(key, msg, userId, { renamed: user.password })` writes it in clear, and so can a `toJSON` that renames nested state. No name matcher can follow a value through a rename. Declare the name, or keep the value out of the log.

**A `toJSON` under `redactStrategy: 'paths'`.** The paths run on what the logger writes, so where the logger walks a value with a `toJSON` it first reads its string-keyed own properties, and those of the objects and functions they hold, at any depth, without running getters. The value holds a named field when a key there equals the last field name of a configured path (the default ones too), when any path ends in `*` and there is any key, when there is a getter, or when the state cannot be read. One walk reads at most 200,000 objects and fields this way; past that the value counts as holding one. The `message` and `stack` an `Error` is built with count when a path ends in that name, not for `*`. A value that holds a named field is not written as its `toJSON` returns it:

- **Not an `Error`:** the whole value is written as the censor. A field of that name outside the path is enough, so this hides more than the path says.
- **An `Error`:** only what two forms of it both write is written: the walk of what its `toJSON` returns, and the form `errorOwnFields: 'safe'` writes (with your `errorOwnFieldNames`), read before `toJSON` is called and without the other own fields that are accessors. They are compared field by field and member by member. A value both write the same is written, and one they write differently is the censor, so a `message` or `stack` that only one of the two forms scrubs is censored. Of the keys only the `toJSON` form has, `type`, `name`, `message`, `stack`, `cause`, `errors` and the `'safe'` field names are the censor, and the others are omitted, as is a key only the `'safe'` form has. If `toJSON` throws, or returns an `Error`, a list or no object, the whole is the censor. The paths apply to what is written. As for any object, under the `err` key a result with no text `name` and `message` is written as an unknown error.

Under `errorOwnFields: 'safe'` an `Error`'s `toJSON` is not called, so none of this applies to it. Unless `shouldDisableDefaultRedact` is on, an `Error` with a `toJSON` and an own key of the default set is the censor whole before all this.

A value that holds no named field is written through its `toJSON`.

**One entry, one line.** Every message argument of the logger service passes through a normalization before it reaches Pino: line separators (`\r`, `\n`, U+2028, U+2029, U+0085) become the two-character sequence `\n`, and every other control character that can drive a terminal (ESC, vertical tab, form feed, backspace, the rest of C0 except TAB, DEL and the C1 range) becomes a readable `\uXXXX` escape. This keeps a message from forging an entry in `pino-pretty` and in any destination that re-renders it. The scrubbed stack gets the same escaping (its newlines are kept).

**The whole line.** `JSON.stringify` leaves DEL, the C1 range, U+2028 and U+2029 as they are, so the logger writes them as `\uXXXX` in the serialized line as its last step: no key, value, binding or base field puts one raw in the line a destination receives. The line parses to the same record, so `err.message` keeps its original text, and a destination that parses the line and renders a value (`pino-pretty` among them) gets back whatever the value holds: outside the normalized message and the stack, such a destination has to escape what it renders.

### Extending the defaults

```typescript
BymaxLoggerModule.forRoot({
  service: { name: 'my-app', version: '1.0.0' },
  redactPaths: [
    '*.internalSecret', // depth-1 wildcard
    'body.creditCard.*', // all fields inside a subobject
    'payload.user.taxId' // exact path
  ]
})
```

The extra paths are **merged** with the defaults, never replacing them.

> [!IMPORTANT]
> A path's **leaf name** is also fed to the name walk, so `redactPaths: ['user.ssn']` censors `ssn` wherever it appears, not only under `user`. That is deliberate: paths are applied by Pino's stringifier, after the per-field size bound, and without this a field covered only by a path could surface inside a truncation envelope's `_preview`. An **array index is not a name**: `redactPaths: ['tokens[0]']` censors the whole `tokens` array, while the quoted form `['obj["0"]']` stays a name.

> Under `redactStrategy: 'paths'` a host-added name covers **only the paths you list**, at that depth, not wherever the name appears; the leaf-name rule above is a property of the default `'names'` strategy. Hiding an error's message does not always remove the same text from its stack: list the error's stack path next to its message path.

### Disabling defaults (not recommended)

```typescript
BymaxLoggerModule.forRoot({
  service: { name: 'my-app', version: '1.0.0' },
  shouldDisableDefaultRedact: true, // ⚠️ emits LOGGER_BOOTSTRAP_WARNING
  redactPaths: ['*.password'] // you own the full list
})
```

A `LOGGER_BOOTSTRAP_WARNING` is emitted on startup so security reviews can audit when PII protection was reduced on purpose.

### An append-only default list

`DEFAULT_REDACT_PATHS` is append-only by contract: a path may be added in any release, and none is removed without a recorded decision and an Apply note in `CHANGELOG.md` that names the field. A field that silently stopped being redacted is a leak nobody would notice.

### Validated trace identifiers

The OTel mixin passes the active span's identifiers through `isValidTraceId` / `isValidSpanId` before injecting them, so a malformed or attacker-influenced value cannot reach the correlation fields your dashboards key on.

### Destination failures are contained

Every `write()` runs inside a try/catch. A destination that throws or rejects produces a `LOGGER_DESTINATION_WRITE_FAILED` line on `stderr` (never back through the logger, which would loop) and the entry is dropped for that sink only. The line is written for the first failure and then at most once every 10 seconds per destination, with `suppressed` counting the failures it stands in for, and shutdown says how many writes the destination failed in total when it failed more than one. A destination whose `onInit()` rejects is reported as `LOGGER_DESTINATION_INIT_FAILED` and removed from the fan-out and shutdown, and never blocks boot. One whose `onShutdown()` fails is reported as `LOGGER_DESTINATION_SHUTDOWN_FAILED`, and the teardown of the others goes on. These lines are library text: the destination is in the `destination` field and never in `msg`, and the error is in `err` (its type and message, never its stack), where the message passes the censor of the message of an entry (`redactPaths`, `redactCensor`), so a credential in the address a destination could not reach is not written.

### What redaction covers, and what it cannot

The walk is bounded: a container nested more than 100 levels deep is written as `[REDACTION_DEPTH_EXCEEDED]`, and a call that visits more than 200000 containers writes `[REDACTION_BUDGET_EXCEEDED]` in place of each further one. The budget bounds the work, not the cost: measured on built `dist` under node 24 (an Apple-silicon laptop), an array of 250000 small objects took 119 ms of the event loop per entry and wrote about 4 MB, most of it the marker repeated for each container past the budget, and 50000 keys in one object took 23 ms. Do not log a collection of unbounded size; log its length and a sample. A stack or message is written at most 16384 characters long and ends with `…[truncated]` when cut. A string under a metadata key is the caller's own data and is written as given: `maxEntrySizeBytes` bounds what a serializer returns, not a metadata string.

Redaction matches **field names**, not values. A secret under a covered name is censored at any depth (under the legacy `'paths'` strategy the four-level ceiling applies instead), but the same secret **embedded inside a string** under an uncovered name travels intact:

```json
{
  "password": "[REDACTED]",
  "renderedBody": "Hi Ana, your reset code is 481920. Expires in 10 minutes."
}
```

No name rule reaches the second case, and scanning values for secret-shaped text would rewrite what you asked to log. **The boundary is yours to hold:** do not put rendered bodies, raw provider responses or whole request payloads into a field, and remember that an upstream error attached as `cause` carries whatever that error carries.

`redactStrategy` governs **your** payload: the record, child bindings and the output of any serializer you supply. The built-in `err` serializer is always name-walked, even under `'paths'`, because the four-level ceiling cannot reach the depth of a `cause` chain. Under `'paths'`, an `Error` anywhere in the record is converted with the default names censored in its own fields and its `cause` chain at any depth, with your paths applied on top; non-`Error` data is matched only by the configured paths.

What you pass to `child()` and `setBindings()`, on the raw logger from `getRawLogger()` too, is redacted, and so is what the `formatters` and `serializers` of child options return. How bindings of the raw logger are redacted follows `redactStrategy`. Under `'names'` they are walked by name, and the `bindings` formatter and the serializers receive that redacted copy, not your objects: a `Date` as a string, a `Map` as `{}`. Under `'paths'`, `child()` of the raw logger leaves them to Pino's redact paths, and your own objects reach the formatters and serializers; the conversion `service.child()` applies does not happen there, so an `Error` under a key other than `err` is written without it, `errorOwnFields: 'safe'` is not applied to that `Error`, and a `Buffer` under a binding key throws with the default redact paths. `redact` and `msgPrefix` are applied as you set them: `redact` replaces the Pino paths for that child (under `redactStrategy: 'paths'`, that includes the ones that redact its bindings), and `msgPrefix` is your own text before each message you pass. Under `'names'`, an object the raw logger formats into the message with `%o`, `%O` or `%j` (`raw.info('user %o', user)`), or takes as the message (`raw.info({}, user)` with no `msgPrefix`, or an `err.message` that is not text), is walked by name too: by default a `Buffer` is written as `[Binary N bytes]`, and an `Error` there is written with the own enumerable fields a logged error keeps (under `errorOwnFields: 'safe'`, the allowed ones) and no added message or stack; under `'all'`, its `toJSON`, if it has one, decides the form. What a `msg` serializer of yours returns is walked the same way. Pino's redact paths apply to a placeholder too. `%s` and `%d` print what Pino prints, **a string is not read**, and under `'paths'` the message is not walked, except what a `msg` serializer returns. Under `'paths'`, what the `formatters.level` of child options returns is still walked by name, and what its `formatters.log` returns goes through the record formatter of the module. Walking a very large object, in bindings or in the message, costs time in proportion to what is read: about 200 ms was measured for a flat object of 200,000 keys.

#### A value interpolated into a string has no name to redact

```ts
// Both identifiers are message text: there is no field for any strategy to match.
logger.warn(`reissueTokens: family revoked userId=${userId} familyId=${familyId}`)

// Same facts, as fields (logKey is yours, in MODULE_ACTION_RESULT form).
logger.warnStructured('AUTH_REUSE_DETECTED', 'token family revoked after reuse detection', userId, {
  familyId
})
```

A value interpolated into a string has no name, so no configuration can redact it. **A value that matters is a field, not text.** A field can be redacted, queried and correlated; inside `msg` it can only be read by a human. The library cannot enforce this, because the decision is made at the call site.

**A key planted on `Object.prototype` is no option.** The options are read as you set them: a value that only the root of a prototype chain holds is skipped, so a pollution cannot turn default redaction off or change the censor. One limit stays, and it is Pino's: a key planted by plain assignment (so it is enumerable) under `level`, `levels`, `msgPrefix` or `levelVal` makes Pino throw: under `level`, `msgPrefix` or `levelVal` (which is read-only) **while the logger is built**, at startup, and under `levels` at the first call of the Nest-style methods (`log`, `warn`, `error`...), because Pino assigns every key a `for...in` over its level table finds to its instance. Others are Pino's and Node's own: a `hasOwnProperty` planted as something that is not a function makes Pino throw while it is built, and so does a `message` that is not a function, which Node's event emitter reaches through the destination streams. All of them fail loudly, write nothing and un-redact nothing. A built-in that the redaction reads and that a program replaces after the import drops the record, and redacts a URL path whole: before each record each one in the table (`GUARDED_BUILTINS` in `src/server/utils/captured-builtins.util.ts`, which `src/server/builtins-scan.spec.ts` holds to the calls of the files it scans, naming with a reason each member it leaves out) is compared with the one the module loaded with, and a logger is not built, nor its options resolved, while one differs. The globals that hold those members (`Reflect`, `Set`, `String`...) are compared too, so a global replaced as a whole counts as a replaced member. The comparison runs before a record, not at each read: a built-in that a `toJSON` or a getter of the record replaces while the record is being redacted may be found only at the next record. A value whose prototype chain does not end within the bound in `resolve-to-json.util.ts` is written as the censor. An error stack fails closed too, since the message would stay in its first line. What a program replaced **before** it imported the logger is what the logger loads with, and is outside the guard. The guard is against a pollution done by assignment, which plants data; a getter or a setter installed with `Object.defineProperty`, and a property made read-only, are outside it.

These guards are best-effort hardening against prototype pollution and replaced built-ins, not a security boundary: code running inside the host process is trusted, as in Node's own threat model. See [SECURITY.md](./SECURITY.md#threat-model-same-process-code).

### A closed pipe does not kill the process

`node app | head` closes the read end of stdout while the application is still writing. Node reports the `EPIPE` asynchronously through the stream's `'error'` event, after `write()` returned, and attaches no default handler to `process.stdout`, so the emit becomes an uncaught exception and the process dies. Every write the library makes to a process stream (default stdout sink, last-resort rescue, pre-init drain, `stderr` reports) installs a swallowing `'error'` listener on first use. The one exception is the stream `pino-pretty` writes through, which attaches listeners of its own. The side effect: the listener sits on the shared `process.stdout`, so an EPIPE raised by your own writes stops being an uncaught exception too. Your own `'error'` listener is never removed or replaced. A custom `ILogDestination` that writes to `process.stdout` should do the same; the [destinations guide](./docs/guidelines/DESTINATIONS-IMPLEMENTATION-GUIDELINES.md) has the pattern.

### Bounded field size

Every serializer, the default `err` one and any you supply, is wrapped so a field whose serialized JSON exceeds `maxEntrySizeBytes` (64 KB by default) is replaced by an envelope with `_truncated`, `_logKey: 'LOGGER_ENTRY_TRUNCATED'`, `_originalSize` and a 200-character `_preview`. A reference back to an ancestor and a `BigInt` are measured as they are written, and a sub-object that is shared by several parents is measured once for each reference, as Pino writes it, so do not log a graph in which large sub-objects are shared widely; an output that cannot be read at all (a `toJSON` or a getter that throws) is written as `{ _redactionFailed: true, _logKey: 'LOGGER_REDACTION_FAILED' }`. With `errorFormat: 'semconv'` or `'both'`, each derived `exception.type`, `exception.message`, `exception.stacktrace` and `error.type` is cut to `maxEntrySizeBytes` UTF-8 bytes as well, ending in `…[truncated]` (omitted under a 14-byte ceiling), on top of the 16 KiB text cap. Both measurements count the bytes in the line: a DEL, C1, U+2028 or U+2029 character is the six bytes of its escape, and what JSON escapes counts as it is written.

### Bounded string length

`maxEntrySizeBytes` bounds what a serializer returns and the derived exception fields, and a string under a metadata key is the caller's own data, written as given. `maxStringLength` bounds that string too, and is off until set. A string longer than the limit is cut to that many characters (UTF-16 units, so a cut never splits a surrogate pair) and ends with `…[truncated]`; what is written is the limit plus 12 characters at most (except the `msg` taken from an object message, which is escaped after the cut and can be longer when it holds control characters), and a string of exactly the limit is written whole.

It applies to every string value of the record at any depth, in an object or an array, after redaction: a value a redaction rule censors is the censor and not a cut text. It does not apply to a key, to a value that is not text, to the log message (capped at 16384 characters, except a message written through `getRawLogger()`; `maxStringLength` does cut the text of an object that is written as the fields of the entry), to the `logKey` of the entry (an identifier, and `event.name` is derived from it), to the bindings of a logger (the service identity and the `context` of an `@InjectLogger` logger are written once, whole), to anything under a key that has a serializer (`err` and the keys of `serializers`): this limit does not cut the error you log under `err`, and `maxEntrySizeBytes` caps what a serializer returns when that output serializes to JSON. The event name and the `exception.type`, `exception.message`, `exception.stacktrace` and `error.type` fields written from an error are added after the cut, so the limit does not apply to them, and the exception fields among them are cut by `maxEntrySizeBytes` (in UTF-8 bytes) and by the cap of 16384 characters, and a key of your own with one of those names is cut like any other string. The names left whole are matched on the root key, so a key of your own named like a key of `serializers` is left whole too. An `Error` placed in the metadata under any other key is data of the record when the cut runs, so its message, its stack and its own fields are cut like any other string. The limit is an integer from 64, because the strings the library writes into a record itself (trace and span ids) are shorter than that. A string the caller supplies, such as a `userId`, a `tenantId`, or a `requestId` taken from an inbound request header, is cut like any other when it is longer than the limit. Setting it makes the record walk run even when no field name is covered (`shouldDisableDefaultRedact: true` and no `redactPaths`), and the walk writes a boxed `String` or `Number`, a `Buffer`, a `Uint8Array` and an `Error` in the metadata as the default redaction already does: a two-byte `Buffer` is written as `[Binary 2 bytes]` and not as `{"type":"Buffer","data":[104,105]}`, while a boxed `Number` is written as `{}` and a boxed `String` as a map of its indexes (`{"0":"a","1":"b","2":"c"}` for `new String('abc')`), as the default redaction writes them. A `redactCensor` longer than the limit is refused at startup, because a censor the cut shortened would no longer be the text you look for in place of a secret.

### Security Checklist

- `shouldDisableDefaultRedact` stays `false`; if it is on, the `LOGGER_BOOTSTRAP_WARNING` must be justified in a security review.
- Every custom field carrying a secret or personal document is added to `redactPaths` at the depths where it appears. The default list covers the standard set, not your domain's.
- `http.excludePaths` regexes are anchored and linear-time: an unbounded pattern runs on every request URL (ReDoS).
- Custom destinations never re-serialize the raw request object; they receive the already-redacted NDJSON line.
- Destination credentials (Loki, Postgres, OTLP) come from the environment, never from module options in source control.
- Log retention at the sink matches your data-retention policy: redaction bounds what is stored, not how long.

---

## 🛡️ Security Table

| Control             | Implementation                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PII redaction       | 71 field names censored at any depth, to a 100-level ceiling, in one snapshotting walk                                                                             |
| Credentials         | `password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `apiKey`, `apiSecret`, `privateKey`                                                            |
| MFA secrets         | `mfaSecret`, `mfaRecoveryCodes`, `totpSecret`                                                                                                                      |
| PCI DSS             | `cardNumber`, `cardCvv`, `cvv`, `cvc`, `cardExpiry`                                                                                                                |
| LGPD documents      | `cpf`, `cnpj`, `rg`, plus `email` as a conservative default                                                                                                        |
| HTTP headers        | `authorization`, `cookie`, `x-api-key`, `x-auth-token`, `set-cookie`, `x-access-token`, `x-amz-security-token`, `x-vault-token`, `x-goog-api-key`, `private-token` |
| Redact list         | `DEFAULT_REDACT_PATHS` is append-only; a removal needs a recorded decision and an Apply note                                                                       |
| Trace injection     | `isValidTraceId` / `isValidSpanId` validate every identifier before it is written                                                                                  |
| URL cardinality     | UUIDs, ULIDs, nanoids and numeric IDs become `:id`; query, fragment and user info go                                                                               |
| Destination failure | Every `write()` is wrapped; a failure goes to `stderr` and is swallowed                                                                                            |
| Field size          | Per-field UTF-8 cap at `maxEntrySizeBytes` (64 KB default), over it a truncation envelope                                                                          |
| Supply chain        | `"dependencies": {}`, no runtime packages of the library's own choosing                                                                                            |

---

## 🧱 Tech Stack

[![Pino](https://img.shields.io/badge/Pino-10-green?style=flat-square)](https://getpino.io)
[![NestJS](https://img.shields.io/badge/NestJS-11-E0234E?style=flat-square&logo=nestjs)](https://nestjs.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Jest](https://img.shields.io/badge/Jest-30-C21325?style=flat-square&logo=jest)](https://jestjs.io)
[![Stryker](https://img.shields.io/badge/Stryker-Mutation_Testing-red?style=flat-square)](https://stryker-mutator.io)
[![pnpm](https://img.shields.io/badge/pnpm-11-F69220?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io)
[![tsup](https://img.shields.io/badge/tsup-9-orange?style=flat-square)](https://tsup.egoist.dev)

---

## 🧪 Testing & Quality

A logger runs on every request of every service that installs it, so every behavior is pinned so that a regression fails a test:

- **100% coverage** (statements, branches, functions, lines), enforced as a release gate across unit and e2e tests.
- **100% mutation score** with [Stryker](https://stryker-mutator.io/) on a cold run, with a `break` threshold of 100. The few mutants no test can kill are suppressed on the line they apply to, each with its reason (`pnpm check:mutants` proves the reasons parse). See the [report](./docs/mutation_testing_results.md).
- **No real I/O in unit tests**: Pino and every destination are mocked, and e2e tests exercise the wired module through `@nestjs/testing` and supertest.

```bash
pnpm test              # unit tests (Jest)
pnpm test:e2e          # end-to-end tests
pnpm test:cov:all      # full coverage gate
pnpm mutation          # Stryker mutation testing
pnpm typecheck && pnpm lint
```

---

## 📖 API Reference

### `PinoLoggerService`

Implements NestJS `LoggerService`. All methods are available via `@InjectLogger()`.

**Structured API** — the `MODULE_ACTION_RESULT` convention. The third parameter is the acting **`userId`**, not a context label (the context comes from `@InjectLogger(ctx)`), and it may be omitted: an ambient `userId` from the `LogContextService` scope is then used.

| Method            | Signature                         | Notes                                                            |
| ----------------- | --------------------------------- | ---------------------------------------------------------------- |
| `info`            | `(logKey, msg, userId?, meta?)`   | Structured info log                                              |
| `warnStructured`  | `(logKey, msg, userId?, meta?)`   | Structured warn log — takes a **message string**                 |
| `errorStructured` | `(logKey, error, userId?, meta?)` | Structured error log — takes an **`Error`**, serialized to `err` |

`meta` carries arbitrary fields, except that `logKey`, `userId` and `context` belong to the payload (read from the authenticated ALS scope, so a metadata bag cannot forge them), `level`, `time`, `msg`, `service`, `service.*`, `deployment` and `deployment.*` are written by the logger itself and are dropped from `meta`, as are `exception.type`, `exception.message`, `exception.stacktrace` and `error.type`, which the logger derives from an error and which are matched by their own spelling, whatever the case, and not folded further (`exceptionType` is a field of yours, and so is `event.name` on a call that has no log key), and `__proto__`, `constructor` and `prototype` are dropped, since they name a prototype chain rather than a field. A key the logger writes from the request context or from the active span (`requestId`, `tenantId`, the trace fields) keeps the logger's value when the payload carries the same key, for `meta`, an object message and the raw Pino logger alike, except `userId`, which a call names as an argument and which wins over the one of the request context; a key the logger does not write, such as a `requestId` outside a request, keeps the payload's own value. A key that only spells one of these keys, or an owned key, is dropped like the key itself (`Level`, `log_key`, `trace_id` for `traceId`, `request.id` for `requestId`): names are compared with the case, the separators `_`, `.` and `-`, white space, control characters, combining marks and the characters that print as nothing folded, the compatibility forms Unicode defines read as the letter they stand for, and a short list of Cyrillic and Greek letters, the dotless `ı` and the small capitals drawn like a Latin one read as it (`trace id`, `trace\u200bId`, `ＲequestId`, `rеquestId`), and `service_name`, `service-version` and the other spellings of the dotted resource keys are the keys themselves (a key such as `service_tier`, which spells none of them, is yours), so a backend that normalises names cannot read the payload's copy as the logger's field. A lookalike letter that is not on the list is kept: the list is not every lookalike Unicode has. The raw Pino logger from `getRawLogger()` bypasses the owned-key guards of `meta` and of an object message, so a payload can still repeat `level`, `service` or `userId` there; the request and trace keys still win, and its fields are still redacted (a string already formatted into its message is not read: see [what redaction covers](#what-redaction-covers-and-what-it-cannot)).

**NestJS `LoggerService` bridge** — the variadic contract NestJS calls, so `app.useLogger()` works. These take a message, not a log key.

| Method    | Signature                              | Notes                                          |
| --------- | -------------------------------------- | ---------------------------------------------- |
| `log`     | `(message, ...optionalParams)`         | → Pino `info`; trailing string is the context  |
| `warn`    | `(message, ...optionalParams)`         | → Pino `warn`                                  |
| `debug`   | `(message, ...optionalParams)`         | → Pino `debug`                                 |
| `verbose` | `(message, ...optionalParams)`         | → Pino `trace`                                 |
| `fatal`   | `(message, ...optionalParams)`         | → Pino `fatal`                                 |
| `error`   | `(message \| Error, stack?, context?)` | An `Error` routes to the serialized `err` path |

**An object as the message.** A plain object (an object literal or a parsed JSON object) passed as the message of `log`, `warn`, `error`, `debug`, `verbose` or `fatal` is written as the fields of the entry, through the same redaction and `maxStringLength` pipeline as any other field, so `this.logger.warn({ event: 'QUEUE_DRAINED', jobs: 7, password })` gives an entry with `event`, `jobs` and a censored `password`. The entry text (`msg`) is its `message` string, else its `event` string, else empty; a `message` that is the text is not repeated as a field. `logKey`, `userId`, `context`, `level`, `time`, `msg`, `service`, `service.*`, `deployment` and `deployment.*` in the object are dropped, as they are from `meta`. The text is censored under the names of the field it came from (`event` or `message`), also with `redactStrategy: 'paths'`, and cut at `maxStringLength` like that field, within the 16 KiB cap that bounds every log message. A serializer keyed `event` or `message` shapes the field and not `msg`; redaction by name is what covers the text. An `Error`, and an object shaped like one (a string `name` and a string `message`), keep their own error-only path (the text of the entry is the `message`, censored under the name `message` as `err.message` is, and the same text is censored where it opens `err.stack`, the stack of each cause and `exception.stacktrace`, and in `exception.message`; like every log message it is capped at 16 KiB and not cut at `maxStringLength`), and a value that is not plain (a class instance, an array) is still written as its string form. An object that is no error to the library but carries a `message` and a `stack` that are text has the message hidden in the header of that `stack`, everything before its first frame, wherever the options hide `message`; the message is hidden wherever the stack repeats it (a `Caused by:` line, a frame), within the part of the stack that is read, and this holds for such an object below the top level of the record as well. The `stack` of any object that is no `Error`, at any depth, is written like the stack of an error: without dependency frames, with control characters escaped and cut at the text limit. An object with more than eight distinct messages under keys that spell `message`, or more than eight keys that spell `stack`, has every stack written as the censor. A `name` that is an object, an array or a function is hidden with the message, as it may carry anything, and a number `name` is kept. The keys the library owns (`exception.type`, `exception.message`, `exception.stacktrace`, `error.type`) are matched as they look in a viewer: the same key in another case, with white space, combining marks, zero-width characters or characters that print as nothing inside it, in fullwidth letters, or with a letter of another script drawn like a Latin one is dropped too, while `errorType`, `exception_type`, `exceptionType` and `event.name` are other keys and are kept. An object whose `toJSON` returns a `message` that is not text and a `stack` carrying a secret that is not the message text leaves nothing to match, so name such a secret in `redactPaths`. Redaction works on field names and never reads the content of a string, so a text a caller passes as a string, such as ``logger.warn(`card ${number}`)``, is written as it is.

**Helpers**

| Method         | Signature    | Notes                                                             |
| -------------- | ------------ | ----------------------------------------------------------------- |
| `child`        | `(bindings)` | New `PinoLoggerService` over a Pino child logger                  |
| `setContext`   | `(context)`  | Global label — ⚠️ singleton; prefer `@InjectLogger(MyClass.name)` |
| `getRawLogger` | `()`         | The underlying Pino instance; bypasses the `meta` guards above    |

> [!NOTE]
> There is no `fatalStructured` / `debugStructured`. Structured `fatal` and `debug` helpers are out of scope until a consumer needs them; use `getRawLogger()` in the meantime.

### `LogContextService`

| Method      | Signature           | Description                                                                                                                           |
| ----------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `run`       | `(store, callback)` | Opens an ALS scope. Any log inside `callback` carries `store` fields. **A nested `run()` REPLACES the enclosing context** — see below |
| `runMerged` | `(store, callback)` | Opens a scope that EXTENDS the enclosing one: outer fields are carried in, `store` overrides them key by key                          |
| `set`       | `(key, value)`      | Adds/updates a field in the current scope. Throws if called outside `run()`. Fields set here reach every subsequent log in the scope  |
| `get`       | `(key)`             | Reads one field from the current scope, or `undefined` when unset or outside a `run()` call                                           |
| `getStore`  | `()`                | Returns current scope or `undefined` outside a `run()` call                                                                           |

**A nested `run()` discards the enclosing context.** The inner scope starts from its own `store` alone, so a field an outer scope had set (a `tenantId` resolved at the edge) is absent for the whole inner scope; nothing throws and `get()` returns `undefined`. Use `runMerged()` when the inner scope should extend the outer one. Replacement is the default because the opposite leaks worse: a background job started inside a request scope would inherit the caller's `userId` and attribute its entries to a user who never triggered it.

### Decorators

| Decorator                       | Target            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@InjectLogger(context?)`       | Constructor param | Injects `PinoLoggerService` pre-bound to the given context string. A class that names a context must be imported before the `forRoot` / `forRootAsync` call is evaluated, which is when the contexts are collected                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `@LogContext(name)`             | Class             | **Deprecated.** Records a context label as class metadata that nothing in this package reads, so the label is never applied, and it does NOT open a `logContext.run()` scope. Use `@InjectLogger(MyClass.name)` for a per-class label                                                                                                                                                                                                                                                                                                                                                                                                                |
| `@LogPerformance(thresholdMs?)` | Method            | Logs `METHOD_EXECUTION` (`info`, fields `method` and `duration`) on completion; `METHOD_SLOW_EXECUTION` (`warn`, plus `thresholdMs`) instead if the duration is strictly greater than the threshold (1000 ms by default); the wrapped method always returns a `Promise`, so apply it to async methods. The threshold must be a finite number of zero or more (a `TypeError` at class definition otherwise). A call that throws or rejects is logged the same way, with no outcome field, and the error is rethrown. The instance must hold a `PinoLoggerService` in a property named `logger`: without one, nothing is logged and no error is raised |

### Injection tokens and helpers

Every token is a `Symbol`, never a string, so it cannot collide with one of yours; `LOGGER_OBSERVABILITY_TOKEN` is registered in the global symbol registry (`Symbol.for`), so a host that loads two copies of the package holds one token, and it collides only with a symbol registered under the identical description. Inject with an explicit `@Inject(TOKEN)`: the package is built without decorator metadata, and so is any consumer built the same way.

| Export                       | Provides                                                                                                                                                                                                           | Use it to                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOGGER_OPTIONS_TOKEN`       | the resolved `ResolvedBymaxLoggerModuleOptions`                                                                                                                                                                    | read the effective configuration, defaults applied                                                                                                            |
| `LOGGER_PINO_INSTANCE_TOKEN` | the underlying Pino instance                                                                                                                                                                                       | hand it to a library that wants a Pino logger                                                                                                                 |
| `LOGGER_DESTINATIONS_TOKEN`  | the destinations array, `readonly ILogDestination[]`                                                                                                                                                               | inspect what is registered; do not mutate it                                                                                                                  |
| `LOGGER_REDACTOR_TOKEN`      | the by-name redaction function, `(value: unknown) => unknown`. With `redactStrategy: 'paths'` it censors no name outside an `Error`, because Pino's path redaction then runs at write time instead                 | apply the module's by-name redaction to a value of your own under the default `'names'` strategy; do not treat it as a sanitization boundary under `'paths'`. |
| `LOGGER_OBSERVABILITY_TOKEN` | the `ILoggerObservability` view of the logger: its counters and the delivery state (see below). Use it to read the counters and `deliveryState()` of the running logger, for a metric or health check of your own. |
| `LOG_CONTEXT_TOKEN`          | the `LogContextService` instance (an alias of the class)                                                                                                                                                           | inject the context by token                                                                                                                                   |
| `REDACT_COMMON_FIELDS`       | the default sensitive field **names**, matched at any depth                                                                                                                                                        | extend the defaults by reference instead of copying the list                                                                                                  |
| `DEFAULT_REDACT_PATHS`       | the legacy path expansion of those names                                                                                                                                                                           | only with `redactStrategy: 'paths'`                                                                                                                           |
| `isValidTraceId(id)`         | `true` for 32 lowercase hex characters that are not all zeros                                                                                                                                                      | apply the rule the trace mixin applies before it injects an id                                                                                                |

### Application helpers

| Helper                                        | When to call it                                                                                                                                                          | Throws or stays silent                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BymaxLoggerModule.useNestLogger(app)`        | right after `NestFactory.create(AppModule, { bufferLogs: true })`; it calls `app.useLogger(logger)` and then `app.flushLogs()`                                           | throws `[BymaxLoggerModule] useNestLogger(app) called but BymaxLoggerModule was not imported`, with the original error as `cause`                                                                                                                                                                      |
| `BymaxLoggerModule.useRequestContext(app)`    | before `app.init()`, when only the correlation scope is wanted                                                                                                           | mounts the scope alone, with no access log                                                                                                                                                                                                                                                             |
| `applyAccessLog(app)`                         | before `app.init()` (or before `app.listen()` when `init()` is not called by you); it mounts the correlation scope and the access log together, ahead of the body parser | throws when the module was not imported. With `http.isEnabled` off it still opens the scope and writes no access entries. A mount after `init()` is not rejected: it mounts behind the parser and the router, and a request the parser refuses or no route matches gets no access entry, with no error |
| `applyRequestIdMiddleware(consumer, routes?)` | in `configure(consumer)` of a module                                                                                                                                     | mounts the request-id scope and the access log through the Nest middleware consumer, on `routes` (default `/`, every route)                                                                                                                                                                            |

`LOGGER_ACCESS_LOG_EXCLUSIONS_TOKEN` (`IAccessLogExclusions`, made of `IAccessLogExclusion`) holds the routes a module keeps out of the access log. `isAcceptableCorrelationId` is the rule an inbound `x-request-id` passes.

### Option and context types (from `@bymax-one/nest-logger`)

| Type                            | What it is                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `BymaxLoggerModuleOptions`      | the options of `forRoot` (the Configuration tables above)                                                    |
| `BymaxLoggerModuleAsyncOptions` | the options of `forRootAsync`: a factory, a class or an existing provider that returns them                  |
| `HttpOptions`, `OtelOptions`    | the `http` and `otel` groups of the options                                                                  |
| `ErrorOwnFieldsMode`            | `'all' \| 'safe'`, the values of `errorOwnFields`                                                            |
| `LogContextBag`                 | the store of a request scope: `requestId`, `tenantId`, `userId`, `traceId`, `spanId` and any key of your own |
| `IncomingHeaders`               | the raw inbound headers an HTTP layer delivers: `Record<string, string \| string[] \| undefined>`            |
| `LOG_CONTEXT_METADATA_KEY`      | the reflect-metadata key under which the deprecated `@LogContext` stores its label                           |

### Counters and delivery state (from `@bymax-one/nest-logger`)

The logger counts what it cuts and what its destinations refuse, and exposes the counts with the state of the fan-out through `LOGGER_OBSERVABILITY_TOKEN`, typed `ILoggerObservability`. Nothing is sent to a destination to read them, and the counts start at zero when the module starts.

| Method                      | Returns         | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `truncatedTotal(reason)`    | `number`        | the fields cut or replaced for a size bound, one cut counting once; the text of an object message is the entry's `msg` field, so an `event` is cut twice, as a field and as `msg`. `TruncationReason` is `'max_entry_size'` (a serializer output over `maxEntrySizeBytes` or one that cannot be measured, or a derived `exception.*` field cut to it) or `'max_string_length'` (a string cut at `maxStringLength`, the text of an object message among them) |
| `destinationErrorTotal()`   | `number`        | the writes the destinations refused (they threw or rejected), over all destinations; an entry dropped for want of queue room is not counted here                                                                                                                                                                                                                                                                                                             |
| `destinationDroppedTotal()` | `number`        | the entries the destinations dropped on their own, over those that define `droppedTotal()`; a report that cannot be used keeps the last usable count (`LOGGER_DESTINATION_DROP_COUNT_INVALID`)                                                                                                                                                                                                                                                               |
| `deliveryState()`           | `DeliveryState` | `destinations` that finished their `onInit`, how many of them `failedInit`, how many are `writeFailing` (refused a write or had an entry dropped), and whether `hasHealthySink`: at least one destination is healthy                                                                                                                                                                                                                                         |

### Level maps (from `@bymax-one/nest-logger`)

`LogEntry.level` is the Pino string label, not the numeric code. A destination writing a numeric column converts with the exported maps:

```typescript
import { PINO_LEVEL_NAMES, PINO_LEVEL_NUMBERS } from '@bymax-one/nest-logger'

PINO_LEVEL_NUMBERS['info'] // 30   — label → numeric code
PINO_LEVEL_NAMES[30] // 'info' — numeric code → label
```

### Types (from `@bymax-one/nest-logger/shared`)

```typescript
type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace'

// What you CONFIGURE.
type ServiceMetadata = {
  readonly name: string
  readonly version: string
  readonly namespace?: string
  readonly instanceId?: string
  readonly environment?: string
}

// What is EMITTED: `instanceId` nests as `service.instance.id`, and the environment is not under `service`.
type EmittedServiceResource = {
  readonly name: string
  readonly version: string
  readonly namespace?: string
  readonly instance?: { readonly id: string }
  readonly [key: string]: unknown
}

type EmittedDeploymentResource = { readonly environment: { readonly name: string } }

type LogEntry = {
  /** Pino string label — `'info'`, not `30`. Convert with `PINO_LEVEL_NUMBERS`. */
  level: LogLevel
  /** ISO 8601 UTC string — `Date.parse(entry.time)` for epoch milliseconds. */
  time: string
  msg: string
  logKey?: string
  /** Present under `resourceFormat: 'nested'` (the default). */
  service?: EmittedServiceResource
  /** Present when an environment resolved — `deployment.environment.name`. */
  deployment?: EmittedDeploymentResource
  /** Derived from `logKey` unless `eventNameField: false`. */
  'event.name'?: string
  context?: string
  requestId?: string
  tenantId?: string
  userId?: string
  traceId?: string
  spanId?: string
  [key: string]: unknown
}
```

The browser report contract is here too, so a front-end can share it: `ClientReport`, `ClientReportBase`, `ClientReportBatch`, `ClientReportCorrelation`, `ClientErrorReport`, `ClientContractViolationReport`, `ClientWebVitalReport`, `ClientReportKind`, `ClientHttpMethod`, `ClientNavigationType`, `ContractProblem`, `WebVitalName`, `WebVitalRating`, `BrowserIngestOutcome` and `BrowserReportOutcome`, with the value lists `CLIENT_REPORT_KINDS`, `WEB_VITAL_NAMES`, `WEB_VITAL_RATINGS`, `BROWSER_INGEST_OUTCOMES` and `BROWSER_REPORT_OUTCOMES`. `LOGGER_BROWSER_INGEST_TALLY_TOKEN` (`IBrowserIngestTally`) names the counts `BymaxLoggerIngestModule` holds and the [metrics](#metrics) read.

`ReservedLogKey` (also from `/shared`) is the union of every value of `RESERVED_LOG_KEYS`, for constraining a log-key argument.

Under `resourceFormat: 'flat'` there is no `service` object: the values arrive as dotted top-level keys (`"service.instance.id"`), which the index signature admits.

### `ILogDestination`

```typescript
interface ILogDestination {
  readonly name: string
  readonly minLevel?: LogLevel
  /** `payload` is a newline-terminated JSON entry, UTF-8 encoded — not an object. */
  write(payload: string): void | PromiseLike<void>
  /** Bytes you hold in a buffer of your own; counted against `destinationQueue.maxBytes`. */
  queuedBytes?(): number
  /** Entries you discarded because you could not send them; exposed as a counter. */
  droppedTotal?(): number
  onInit?(): void | PromiseLike<void>
  /** Called once after EVERY destination's `onInit` settled. Only useful if you buffer. */
  onRegistryReady?(status: {
    readonly heldEntriesDeliveredElsewhere: boolean
  }): void | PromiseLike<void>
  onShutdown?(): void | PromiseLike<void>
}
```

---

## 🚨 Error Code Catalog

Two kinds of failure, and they surface differently. A **thrown `Error`** carries no code field: it carries a message prefixed with the emitting class, which is what you match on (`LOGGER_BUILTINS_REPLACED` is the whole message). A **log key** is a code you can filter on: it is the `logKey` of an entry or of a `stderr` line, or the `_logKey` of an envelope inside an entry.

### Thrown errors

| Message starts with                                      | Thrown from                                              | When                                                                                                                                                                                                                | Action                                                           |
| -------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `[BymaxLoggerModule] options.`                           | `forRoot` / `forRootAsync`, at module setup              | any option fails validation: a missing `service`, a `level` outside the set, a bad type, a list option with more than 10000 entries or a length that is not a count, an option object with more than 256 prototypes | Fix the option the message names                                 |
| `LOGGER_BUILTINS_REPLACED`                               | `forRoot` / `forRootAsync`, and when the logger is built | a built-in the logger reads names with was replaced after the library was loaded                                                                                                                                    | Remove the patch, or apply it before the library is imported     |
| `[BymaxLoggerModule] options could not be read`          | `forRoot` / `forRootAsync`, at module setup              | an option the host supplies threw when it was read (a getter or a Proxy trap)                                                                                                                                       | Fix the option; the error the host threw is the `cause`          |
| `[BymaxLoggerModule] useNestLogger(app) called but`      | `BymaxLoggerModule.useNestLogger`                        | the module was never imported into the application                                                                                                                                                                  | Import `BymaxLoggerModule` before calling it                     |
| `[BymaxLoggerModule] applyAccessLog(app) called but`     | `applyAccessLog`                                         | the module was never imported into the application                                                                                                                                                                  | Import `BymaxLoggerModule` before calling it                     |
| `[BymaxLoggerModule] useRequestContext(app) called but`  | `useRequestContext`                                      | the module was never imported into the application                                                                                                                                                                  | Import `BymaxLoggerModule` before calling it                     |
| `[BymaxLoggerIngestModule] registered twice`             | application init                                         | the route is mounted at two different paths                                                                                                                                                                         | Mount the route once                                             |
| `[LogPerformance] thresholdMs must be`                   | `@LogPerformance`, at class definition                   | the threshold is not a finite number of zero or more (a `TypeError`)                                                                                                                                                | Pass a finite number of milliseconds                             |
| `[PrettyDevDestination] pino-pretty is not installed`    | `PrettyDevDestination.onInit`                            | the destination is registered and resolving `pino-pretty` itself fails                                                                                                                                              | Install `pino-pretty` or drop the destination                    |
| `[PrettyDevDestination] pino-pretty failed to start`     | `PrettyDevDestination.onInit`                            | `pino-pretty` is found but importing it or building the transform throws                                                                                                                                            | Read the message and the error's `cause`: it is the real failure |
| `[PrettyDevDestination] refused in production`           | `PrettyDevDestination.onInit`                            | `NODE_ENV` is exactly `production`                                                                                                                                                                                  | Use `DefaultStdoutDestination` in production                     |
| `[LogContextService] set() called outside run() scope`   | `LogContextService.set`                                  | called with no active `run()`                                                                                                                                                                                       | Wrap the work in `logContext.run({ ... }, () => ...)`            |
| `[LogContextService] Refusing to set unsafe context key` | `LogContextService.set`                                  | the key is `__proto__`, `constructor` or `prototype`                                                                                                                                                                | Use an ordinary key                                              |

The `PrettyDevDestination` errors are thrown inside `onInit`, which the registry contains: the boot continues and the failure is reported as `LOGGER_DESTINATION_INIT_FAILED` below.

### Log keys

| Code                                    | Level       | Surfaces as                                   | Fields                                                                                                    | When                                                                                                                                                                             | Action                                                                                                      |
| --------------------------------------- | ----------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `LOGGER_BOOTSTRAP_OK`                   | `info`      | log entry                                     | none of its own                                                                                           | every `onInit` and `onRegistryReady` has settled or timed out, failed or not                                                                                                     | None. Written once                                                                                          |
| `LOGGER_SHUTDOWN_OK`                    | `info`      | log entry                                     | `destinations` (the number about to be closed)                                                            | shutdown starts, before any `onShutdown`                                                                                                                                         | None. Where `info` is written, its absence means the process was killed rather than shut down               |
| `LOGGER_DESTINATION_INIT_FAILED`        | `error`     | NDJSON line on `stderr`                       | `destination`, `err` (`type`, `message`), `msg`                                                           | `destination.onInit()` or `destination.onRegistryReady()` throws, rejects or exceeds `destinationHookTimeoutMs` (a destination whose `onInit` succeeded keeps receiving entries) | A sink whose `onInit` failed is removed from the write fan-out and shutdown; boot continues                 |
| `LOGGER_DESTINATION_SHUTDOWN_FAILED`    | `error`     | NDJSON line on `stderr`                       | `destination`, `err`, `msg`                                                                               | `destination.onShutdown()` throws, rejects or does not settle within the shutdown budget                                                                                         | Anything the sink still held is lost                                                                        |
| `LOGGER_DESTINATION_WRITE_FAILED`       | `error`     | NDJSON line on `stderr`                       | `destination`, `err`, `msg`, and `suppressed` (failures not reported since the last line) when above zero | `destination.write()` throws or rejects                                                                                                                                          | Entry dropped for that destination; others continue                                                         |
| `LOGGER_DESTINATION_DROP_COUNT_INVALID` | `error`     | NDJSON line on `stderr`, once per destination | `destination`, `err`, `msg`                                                                               | `destination.droppedTotal()` throws or returns a count that cannot be used, such as one below the last                                                                           | The last usable count is kept; fix the destination so its count only grows                                  |
| `HTTP_UNEXPECTED_ERROR_DROPPED`         | `error`     | NDJSON line on `stderr`                       | `destination` (`PinoUnexpectedErrorSink`), `err`, `msg`                                                   | `PinoUnexpectedErrorSink` could not log a report (the logger threw, or the report could not be read)                                                                             | The report is dropped; the line names why. The response is unaffected                                       |
| `LOGGER_OTEL_API_BROKEN`                | `warn`      | NDJSON line on `stderr`, once                 | `err`, `msg`                                                                                              | `@opentelemetry/api` is installed but unusable                                                                                                                                   | Reinstall it, or turn `otel.shouldAutoInjectTraceContext` off; until then `traceId` and `spanId` are absent |
| `LOGGER_BOOTSTRAP_WARNING`              | `warn`      | log entry                                     | `reason: 'OTEL_API_UNAVAILABLE'`, `shouldAutoInjectTraceContext: true`                                    | `otel.shouldAutoInjectTraceContext` is on and `@opentelemetry/api` cannot be loaded                                                                                              | Install `@opentelemetry/api`, or turn the option off; until then `traceId` and `spanId` are absent          |
| `LOGGER_BOOTSTRAP_WARNING`              | `warn`      | log entry                                     | `shouldDisableDefaultRedact: true`, `redactPathCount`                                                     | `shouldDisableDefaultRedact` is on                                                                                                                                               | None; the entry exists so a security review can audit it                                                    |
| `LOGGER_ENTRY_TRUNCATED`                | the entry's | `_logKey` in the envelope                     | `_truncated`, `_originalSize` (`-1` when it could not be measured), `_preview`, in place of the field     | a serialized field exceeds `maxEntrySizeBytes` or cannot be measured                                                                                                             | Reduce the payload or raise the ceiling                                                                     |
| `LOGGER_REDACTION_FAILED`               | the entry's | `_logKey` in the envelope                     | `_redactionFailed: true`                                                                                  | a record cannot be walked by the redactor (a throwing getter, a hostile proxy in the metadata)                                                                                   | The record is dropped whole, never partly emitted; the message stays. Find the value that broke the walk    |

Some `stderr` reports are plain text, carry no key and start with `[DestinationRegistry]`: a full destination queue (with the entries dropped since the last report), the totals of dropped entries and of failed writes at shutdown, a drain that ended with entries still queued, and the destinations whose `onShutdown` was not called because the shutdown budget was spent.

---

## 🪜 Level Mapping

| Pino | Pino string | NestJS    | Typical use                               |
| ---- | ----------- | --------- | ----------------------------------------- |
| 60   | `fatal`     | —         | Process about to exit                     |
| 50   | `error`     | `error`   | Failure requiring human attention         |
| 40   | `warn`      | `warn`    | Recoverable anomaly                       |
| 30   | `info`      | `log`     | Significant business events               |
| 20   | `debug`     | `debug`   | Implementation detail for troubleshooting |
| 10   | `trace`     | `verbose` | Ultra-granular (rarely in prod)           |

---

## ⚡ Performance

Measured by this repository's own benchmark (`pnpm bench`, see [bench/README.md](./bench/README.md)) on the shipped configuration, which is what `forRoot({ service })` builds with nothing else set: name-walk redaction and the composed ALS/OTel mixin, inside an active request context, writing to a no-op sink.

- **About 274,000 entries/s** through the full production path, which retains 0.345× of the throughput of the bare wrapper (no redaction, no mixin) measured the same way.
- The legacy `redactStrategy: 'paths'` is about seventy times slower in the same bench run, and its cost grows with the number of default paths.
- One call through the shipped configuration, for an entry of four fields (the median of five runs of 200,000 calls, three runs on one machine under Node 24 that was not idle): a string line about 1.2 µs, a structured call with `meta` about 3.9 µs, and an object message between 3.3 and 3.8 µs. That is about 2.8 to 3.1 times the string line, and the same work as `meta`: an object message is a structured call, so the cost is the fields and not the form. The ratio depends on how cheap the string line is on the machine, so compare your own runs of both. Comparing the names of a payload with the keys the logger owns and writes adds a small cost to each structured call and each object message.

Absolute figures depend on the machine; the benchmark gates the ratios so a regression fails CI: the shipped path must keep 0.20 of the bare wrapper, and an object message must keep 0.20 of the throughput of a string line.

---

## 🚫 What This Library Does NOT Do

- ❌ **OTel SDK initialization** — consumer's responsibility in `main.ts`
- ❌ **Custom metrics** (OTel Metrics API) — use `@opentelemetry/api` directly
- ❌ **Alerting** — configure your OTLP backend
- ❌ **Log aggregation UI** — Grafana, Datadog, Honeycomb
- ❌ **Sentry SDK** — install `@sentry/node` in the consumer if desired
- ❌ **Immutable audit logs**
- ❌ **File rotation built in** — write a destination on `pino-roll` (see the [destinations guide](./docs/guidelines/DESTINATIONS-IMPLEMENTATION-GUIDELINES.md))
- ❌ **Fastify** — the HTTP integration targets the Express adapter (`@nestjs/platform-express`)
- ❌ **`pino-http`** — `HttpLoggingInterceptor` is a NestJS-native replacement; running both produces duplicate logs

---

## 🤝 Contributing

Development follows the Bymax coding standards: TypeScript strict (`noImplicitAny`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), a 100% coverage gate, Conventional Commits (commitlint + husky), peer dependencies only, boolean identifiers prefixed `is`/`has`/`should`/`can`, and log keys in `MODULE_ACTION_RESULT` form.

```bash
git clone https://github.com/bymaxone/nest-logger.git
cd nest-logger
pnpm install
pnpm test && pnpm typecheck && pnpm build
```

---

## 🔒 Security Policy

If you discover a security vulnerability, please **do not** open a public issue. Email **support@bymax.one** with details.

---

## 📄 License

[MIT](./LICENSE) © [Bymax One](https://github.com/bymaxone)

---

<p align="center">
  <sub>Built with ❤️ by <a href="https://github.com/bymaxone">Bymax One</a></sub>
</p>
