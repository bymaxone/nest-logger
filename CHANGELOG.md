# Changelog

All notable changes to `@bymax-one/nest-logger` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Versioning is **not** strict [SemVer](https://semver.org/spec/v2.0.0.html) while this API is pre-stable: breaking changes ship in minor and patch releases by explicit `@bymax-one` policy, so a version number carries no compatibility information. The **Apply to a derived backend** note, on the entries that carry one, is the compatibility contract — read it, not the number.

The `release.yml` workflow extracts the section matching the pushed `vX.Y.Z` tag
as the GitHub Release body, so each released version needs a matching `## [X.Y.Z]`
heading here.

## [Unreleased]

## [1.9.1] - 2026-12-19

A patch: no option is refused that was accepted before. The default ceiling of the browser ingest route now fits a default batch, `LokiDestination` refuses a credential that could never be sent, and 9 more field names are censored by default.

### Fixed

- `@bymax-one/nest-logger/ingest`: **default `maxReportsPerSecond` 10 -> 50, so a default batch of 20 fits.** The ceiling counts reports logged per second for the whole process, and a batch holds up to `maxReportsPerBatch` (20 unless set), so on defaults the first full batch from an idle process was answered `204` and only 10 of its 20 reports were logged; the rest were counted as `overloaded`. The default now sits above the default batch, and the browser reporter's own default batch (`maxBatch` 20) fits. **Apply:** a host that set `maxReportsPerSecond` below its `maxReportsPerBatch` still drops the excess of every full batch, as documented, and still counts it in `overloaded`: raise the ceiling or lower the batch. A host on the default needs nothing, and a host that set the ceiling explicitly keeps its value.
- `@bymax-one/nest-logger/loki`: **`new LokiDestination` throws when `authorization` holds a character `fetch` cannot send.** A control character (the tab excepted), or a character above U+00FF, inside the value made `fetch` throw on every push, so the destination dropped every entry while the application ran on. The error names the option and never the value. The space, tab, carriage return and line feed at the ends of the value are dropped, as `fetch` does, so a credential read from a file with a trailing newline still delivers.
- Documentation: the README and the `./browser` source now say exactly what each side scrubs from a URL. The page replaces everything from any `?` or `#`; the server replaces a query or fragment only when a `/` comes before it or a `=` follows it. The `tenantId` of the admin filter is cross-referenced from the request-header section: it must come from your own session, never from the header the logger records.

### Changed

- **More fields are censored by default (71, from 62).** Appended to the default list, which stays append-only: `currentPassword`, `confirmPassword`, `passwd`, `x-access-token`, `x-amz-security-token`, `x-vault-token`, `x-goog-api-key`, `private-token` and `authToken` (`auth_token` folds to the same key under the default `'names'` strategy). **Apply:** a host that logs one of these names and reads its value back from the log now finds it censored. The only switch that uncensors a default name is `shouldDisableDefaultRedact`, which turns every default off; read the value from your own store instead of from the log.

## [1.9.0] - 2026-12-19

This release refuses, at registration, option values that pass their own bounds but cannot work together; each break states its migration below.

### Breaking

- `@bymax-one/nest-logger/ingest`: **`BymaxLoggerIngestModule` refuses `rateLimit.reportsPerMinute` below `maxReportsPerBatch` at registration.** A client's batch is admitted whole or not at all, so a per-minute budget smaller than the largest batch could never admit it: the batch was answered `rate_limited` with `retryAfterSeconds: 60` on an idle client, and again on every retry. The error names both options. Pass a `reportsPerMinute` of at least `maxReportsPerBatch` (20 unless set), or lower `maxReportsPerBatch`.

- `@bymax-one/nest-logger/admin`: **`BymaxLoggerAdminModule` refuses a `maxWindowMs` below 1000.** The smallest `stepMs` is 1000 and a step must divide the window, so no step was valid for such a window and `countByLevelOverTime` always threw `logger.invalid_query`; `countByLevel` still worked. The error says the window must be at least the smallest `stepMs`. Pass a `maxWindowMs` from 1000 up, or omit it for the default of 7 days.

- `@bymax-one/nest-logger/loki`: **`new LokiDestination` throws when `batchSize` is larger than `bufferLimit`.** The buffer drops its oldest entry past `bufferLimit`, so a larger batch could never fill: the push that `batchSize` promises as immediate waited for `flushIntervalMs`, and a burst lost entries meanwhile. The error names both options and their values. A `bufferLimit` below the default `batchSize` of 100 now needs a `batchSize` of its own: pass `batchSize` no larger than `bufferLimit`.

**Apply to a derived backend:** before upgrading, check the three values above in your configuration; a configuration that passes none of them, or passes values that meet the bounds, needs nothing. A host that sets `bufferLimit` below 100 without a `batchSize`, a `rateLimit.reportsPerMinute` below its `maxReportsPerBatch` (20 unless set), or a `maxWindowMs` below 1000 fails at startup with an error that names both options, instead of running with a limit that could not work.

## [1.8.0] - 2026-12-18

This release changes `@bymax-one/nest-logger/browser` so that invalid options are refused at construction; each break states its migration below.

### Breaking

- `@bymax-one/nest-logger/browser`: **`createBrowserReporter` throws a `TypeError` at construction when `flushIntervalMs` is not above 0 and at most 2147483647 (2^31-1), the longest delay a timer keeps.** `NaN`, `Infinity`, zero, a negative number and 2147483648 are refused; before, they were accepted and the timer fired at once. A host that passes such a value now fails at construction: pass a number from 1 to 2147483647, or omit the option for the default of 5000.

- `@bymax-one/nest-logger/browser`: **`createBrowserReporter` throws a `TypeError` naming the option at construction when `maxQueue`, `maxBatch` or `maxBodyBytes` is not a positive safe integer.** `NaN`, `Infinity`, zero, a negative number and a fraction are refused. Before, they were accepted, and several did harm: `NaN` or `Infinity` as `maxQueue` left the queue without a bound; `0` or a negative number kept only the newest report; `0`, a negative number or `NaN` as `maxBatch` sent empty requests one after another and made the page hang when it was hidden; `NaN` or `Infinity` as `maxBodyBytes` removed the byte limit, and `0` or a negative number sent one report per request. A host that passes such a value now fails at construction: pass a whole number from 1 up, or omit the option for the default (50, 20 and 60000).

### Fixed

- `@bymax-one/nest-logger/browser`: a `maxBatch` below 1 or `NaN` looped forever on pagehide and posted empty batches. The reporter now refuses such a value at construction (see Breaking above).
- `@bymax-one/nest-logger/browser`: a `Retry-After` is clamped to the five-minute backoff ceiling, and a value that is not finite or is not in the future (`Infinity`, a negative number, a past date) asks for no wait, so a hostile or misconfigured header can no longer fire the retry at once or hold the page's beacons back for days.

## [1.7.1] - 2026-12-16

### Added

- `LoggerCapabilitiesContributor`, `BYMAX_LOGGER_CAPABILITIES`, `ILoggerCapabilityContribution` and `ILoggerCapabilityEntry`: the logger describes itself to the capability registry of `@bymax-one/nest-core` 1.8.3 or later, with eight fixed names (`logger`, `logger.http`, `logger.exceptions`, `logger.otel`, `logger.destinations`, `logger.ingest`, `logger.admin`, `logger.metrics`); only `logger.ingest` is public. The contract is restated locally, and nothing from `@bymax-one/nest-core` enters the server bundle.

- `LogQueryService.countByLevelOverTime`: the counts per level per step of a window, from one range query. `stepMs` divides the window; the buckets sum to `countByLevel`, except that a stamp inside a millisecond at either end of the window can differ by one (README, Counts over time). Lines with no level label stay apart in `unindexed`.
- `LogQueryService.countByEvent`: the most frequent event names of a window, with `total`, `others` and `dropped`. It throws `LogEventNamesNotEnabledException` when names are off.
- `LogCountParams.tenantId`, a filter on the `tenantId` member of a line, and `LogQueryEntry.event`, the event name of an entry, absent when the line has none. The admin option `eventNameField` (`'event.name'` by default, `false` to turn names off) names the member read; `describeConfig` reports it with `maxBuckets` and `minStepMs`.

### Changed

- The `./browser` sources are type-checked and built in their own TypeScript project, so the DOM types no longer reach the server program. It changes no emitted JavaScript; `dist/browser/index.d.ts` loses eight comment lines.

There is no breaking change in this release.

**Apply to a derived backend:** nothing is required to upgrade. The new capability contributor is registered by `BymaxLoggerModule` itself. A `LogQueryEntry` now carries `event` when the stored line holds a valid event name in the field named by `eventNameField` (`'event.name'` by default); a test that compares an entry to a fixed object with strict equality must add it, or set `eventNameField: false` to keep the old shape.

## [1.7.0] - 2026-12-15

### Added

- The `./ingest` subpath, `BymaxLoggerIngestModule`: takes batches of browser errors, contract violations and web vitals and writes them through the application's logger, with a per-client rate limit, sampling, repeat and process ceilings. Its route, mounted with `controller: true`, is anonymous and rate limited, and writes no access entry. A report older than 24 hours or more than 5 minutes ahead is dropped as `stale`. Report text keeps nothing after a censored query or fragment, so a stack frame whose URL carries a query loses its line, column and closing parenthesis.
- `/shared`: the browser report types and value lists.
- The `./browser` subpath, `createBrowserReporter`: the client of the ingest route. It queues errors, contract violations and web vitals in the page, cleans their text, splits batches by their UTF-8 size against `maxBodyBytes`, sends them with `fetch` and, when the page is hidden, with `navigator.sendBeacon` as `text/plain`, and tries again after a `429` or a `5xx`. It has no dependency and imports nothing from Node. It weighs 2,300 B minified and brotli-compressed, over the 2 KB target: the checks that keep a malformed report from getting its whole batch refused stay, because the page never sends a refused batch again. Not run in a real browser. A dropped batch has no hook in this version.
- `BymaxLoggerIngestModule`: `maxReportsPerSecond` defaults to 10 for the whole process (range 1 to 10000).
- The `bymax_logger_browser_batches_total`, `bymax_logger_browser_reports_total` and `bymax_logger_browser_web_vitals_total` counters of `LoggerMetricsContributor`.
- `RESERVED_LOG_KEYS.BROWSER_ERROR_REPORTED`, `BROWSER_CONTRACT_VIOLATED`, `BROWSER_VITAL_MEASURED` and `BROWSER_INGEST_REFUSED`: the names are now reserved.
- `LOGGER_ACCESS_LOG_EXCLUSIONS_TOKEN` and `isAcceptableCorrelationId`; in `./shared`, `LOGGER_BROWSER_INGEST_TALLY_TOKEN` and `IBrowserIngestTally`.

### Changed

- URL path segments also recognise the JSON Web Token header forms of report text.

### Fixed

- A `storeUrl` of the admin module with a bare `?` or `#`, or with a trailing space, was accepted and every read then failed. The URL is now stored from its parsed origin and path.
- A full answer of the log store holding rows outside the range asked for could give `nextCursor: null` with more entries left. Such an answer now fails as `logger.store_unavailable`. A store that keeps the `query_range` contract never sends one.
- A store row whose timestamp or line is not a string is dropped, and it now counts towards a full page: the page leads to the next one, or fails as `logger.store_unavailable` when it has no entry to continue from. `LOG_QUERY_ROWS_DROPPED count=<n>` is logged as a warning at most once a minute, with the rows dropped since the last one.
- In any other row, a timestamp that is not 1 to 25 digits now fails as `logger.store_unavailable` before it is converted.

**Apply to a derived backend:** nothing is required to upgrade. The new `./ingest` and `./browser` subpaths are opt-in. If an event of yours is named `BROWSER_ERROR_REPORTED`, `BROWSER_CONTRACT_VIOLATED`, `BROWSER_VITAL_MEASURED` or `BROWSER_INGEST_REFUSED`, rename it, since those names are now reserved.

## [1.6.2] - 2026-12-14

### Added

- `RESERVED_LOG_KEYS.LOGGER_DESTINATION_DROP_COUNT_INVALID`: written once per destination on `stderr` when its `droppedTotal()` cannot be used. The name is now reserved, so an application event should not use it.

### Fixed

- A destination whose `droppedTotal()` went down or threw could make a `/metrics` scrape fail, because the total went down and a counter cannot. Such a report now keeps the destination's last usable count.

**Apply to a derived backend:** nothing is required to upgrade. If an event of yours is named `LOGGER_DESTINATION_DROP_COUNT_INVALID`, rename it.

## [1.6.1] - 2026-12-14

### Breaking

- `ILoggerObservability` has a new required method, `destinationDroppedTotal()`: the entries the destinations dropped on their own. Code that implements the interface, such as a provider of your own under `LOGGER_OBSERVABILITY_TOKEN` or a test double, must add it; return `0` if nothing is dropped.

### Added

- **`@bymax-one/nest-logger/loki`**: `LokiDestination` ships entries to Grafana Loki in batches, with the stream labels `service_name`, `deployment_environment` and `level` (a line with no level, or with one the library does not have, is `unknown`, one that is not a JSON object `unparsed`). A failing Loki never reaches the application: a 5xx, a 408, a 429, a redirect (which is not followed) or a network failure re-queues the batch and a full batch does not trigger another push until `flushIntervalMs` has passed, any other 4xx drops it, and past `bufferLimit` the oldest entry held is dropped and counted.
- **`@bymax-one/nest-logger/admin`**: `BymaxLoggerAdminModule` and `LogQueryService` (`queryEntries`, `countByLevel`, `listFacets`, `describeConfig`) read a Loki store; `describeLoggingPolicy` reads the logger options. The module registers services only, with no route and no guard. Entries are typed, inside the window asked for, with the client address masked and the request target cleaned; a redirect from the store is not followed; filters are levels, services, text, trace id, request id and error class. Every caller-set number is bounded; the only requests it can make are constant `GET` paths, which `pnpm check:admin-readonly` and `pnpm check:admin-types` enforce. Errors are `logger.store_unavailable`, `logger.invalid_query`, `logger.limit_exceeded` and `logger.not_configured`.
- **`@bymax-one/nest-logger/shared`**: the label constants `LOKI_SERVICE_LABEL`, `LOKI_DEPLOYMENT_LABEL`, `LOKI_LEVEL_LABEL`, `LOKI_LEVEL_UNKNOWN`, `LOKI_LEVEL_UNPARSED` and `LOKI_STREAM_LABELS`.
- `ILogDestination.droppedTotal?()` and the counter `bymax_logger_destination_dropped_total` on `./observability`: entries a destination dropped, for a destination that defines the method. A destination that does not is unchanged.

### Security

- The user info and the `#fragment` of a request target no longer reach the log. Only the query string was removed, so an absolute-form target (one carrying a user name and a password before the host) or a target sent with a fragment was written as received in `url`, `fullUrl`, `req.url` and the not-found message. User info is now written as `REDACTED:REDACTED@` and the fragment is removed. A password that holds an unencoded `/` or `\` is not recognised.

**Apply to a derived backend:** unless you implement `ILoggerObservability` yourself (see Breaking), nothing is required to upgrade. `./loki` and `./admin` are opt-in and add no peer dependency. A request target that carried user info or a `#fragment` is no longer written as received, so update a log query or a test that matches the old text.

## [1.6.0] - 2026-12-12

### Breaking

- **Node.js 26 or later** is required (`engines.node` is `>=26.0.0`). Node 24 is no longer supported.
- **NestJS 12 only.** `@nestjs/common` and `@nestjs/core` are peers at `^12.6.0`; the 11 line is dropped.
- **ESM only.** The CommonJS build is gone: no `.cjs` or `.d.cts` file and no `typesVersions`. Each subpath of `exports` declares `types` and `default`, so `require()` of the package loads the ESM build through the `require(esm)` of Node. A path that named a `.cjs` or `.d.cts` file no longer resolves.
- The `@opentelemetry/api` peer is `^1.10.0`.
- `BymaxLoggerModule` no longer mounts an Express error layer, and the class has no constructor parameter and no `configure` method. NestJS 12 keeps the parser error as the `cause` of the exception, which `HttpExceptionFilter` reads.
- The `@bymax-one/nest-core` peer, used by the `./observability` subpath, is `^1.8.0`: the 1.6 and 1.7 releases ask for NestJS 11.
- The optional peers of the `./observability` subpath are `@bymax-one/nest-core` and `@prometheus-io/client` `^0.16.1`, the latter in place of the deprecated `prom-client`. The counters, their names, labels and help texts are unchanged.
- `HttpExceptionFilter` answers 500 for an application's own plain `HttpException`, not a subclass, whose response is the status text and whose `cause` is a 4xx `http-errors` error of the same status with `expose: false`: it has the shape NestJS 12 gives a hidden error, and the access log may record the original status in that case.

The other exported names and types are unchanged.

### Fixed

- A client error with the `http-errors` shape keeps its answer on NestJS 12, whose Express adapter rebuilds it as an `HttpException` before any filter runs: `HttpExceptionFilter` reads that exception back from its `cause`, so the body stays `{ statusCode, message }` and a 415 does not repeat the encoding or charset the client sent. A plain `HttpException`, not a subclass, built with the message of such a `cause` as its response and the status of that `cause` is answered the same way.

### Security

- An error of the body parser with a fixed log text (`entity.parse.failed`, `entity.verify.failed`, `encoding.unsupported`, `charset.unsupported`) no longer copies request content into the log, wherever the parser is mounted. `HttpExceptionFilter`, the access log, the logging interceptor, `PinoUnexpectedErrorSink` and the Nest-style methods of `PinoLoggerService` (`log`, `error`, `warn`, `debug`, `verbose`, `fatal`) write the fixed text in its place, without the parser's `body` field or stack. `error()` is what Nest's own exception handler calls when the filter is off and the logger is the application's. Where an error of your own keeps a parser error as its `cause`, or among the errors of an `AggregateError`, the nested one is written the same way. What you hand over yourself is written as it is: a parser error you pass to `errorStructured` or as a field, and what your own `toJSON` returns. So is one you keep in a field of your own error other than `cause` or `errors` (`original`, for one), which can be written with its `body`, and the message of a parser error whose status is 500 or more, including what your `verify` wrote in it. The redaction walk does not reach every value: with every redaction off (`shouldDisableDefaultRedact: true`, no `redactPaths`, `errorOwnFields` not `'safe'`), and in the message, placeholders and child bindings of the raw Pino logger under `redactStrategy: 'paths'`, a parser error that an error of yours keeps as `cause` or in `errors` can be written with its `body`.

**Apply to a derived backend:** run Node 26, move the NestJS packages to 12 and `@opentelemetry/api` to 1.10 or later (with an `@opentelemetry/sdk-node` that accepts it, 0.300.0 or later), and drop any reference to a `.cjs` or `.d.cts` file of this package. With the `./observability` subpath, also move `@bymax-one/nest-core` to 1.8 or later, replace `prom-client` with `@prometheus-io/client`, and import `Registry` and the metric classes from the new package. A Jest suite that loads NestJS 12 needs `node --experimental-vm-modules`.

## [1.5.3] - 2026-12-07

### Fixed

- DEL, the C1 range (U+0085 among them), U+2028 and U+2029 are written as `\uXXXX` in the whole serialized line. JSON leaves them as they are, so one outside the normalized message and the stack reached the line raw, where a viewer can break the line or drive a terminal on it. The line parses to the same record. Each now takes six bytes, and `maxEntrySizeBytes` counts those six: a serialized field or an `exception.*` attribute that holds them can be replaced or cut where it was written whole, and `_originalSize` is its size in the line. A search of the raw text for the character itself no longer matches.
- The cut of the `exception.*` attributes to `maxEntrySizeBytes` counts the bytes written in the line, what JSON escapes included. It counted the text's own bytes, so a written attribute could be several times the ceiling. A stack near the ceiling is now cut slightly earlier, because each newline counts as two bytes.
- The search that hides a message wherever a stack repeats it, and the NestJS methods, no longer read past the end, or before the start, of what they hold, where a value planted on `Object.prototype` would be read as data: the search could miss a later copy, and the methods could take their `stack` or `context` from it when a call passed fewer params. This is hardening against prototype pollution, which `SECURITY.md` does not treat as a security boundary.

## [1.5.2] - 2026-12-07

### Fixed

- With `http.isEnabled`, GraphQL resolvers and microservice handlers failed before they ran: the global interceptor and exception filter read an HTTP request that such a call does not have. A GraphQL client received a `TypeError` message and a microservice caller `Internal server error`. Both now act on HTTP calls only; the handler runs, and its errors are answered and logged by Nest as with no filter.
- `HttpExceptionFilter` bound to a WebSocket gateway logs the error and returns. It threw a `TypeError` in its place, which can end the process on `@nestjs/platform-ws` before 11.2.7.
- `info(logKey, message)` and `warnStructured` given something that is not a string as the message, as code without types can do, no longer throw. The message is written as text: a binary value as `[Binary N bytes]`, a value with no text form as `Unreadable log message`, anything else as its text.

### Documentation

- The README says that under `redactStrategy: 'paths'` a path that hides an error's message does not always cover its stack: list the stack path too.

## [1.5.1] - 2026-11-30

### Fixed

- A global that holds a built-in the redaction reads (`Reflect`, `Set`, `String`...), replaced as a whole after the library was loaded, makes the logger drop the record and refuse to be built, as a replaced member of that global already did. Before, every member stayed the one loaded, so the guard answered intact while the code read the replacement.
- An `Error` whose `stack` is not text is written with its name and message and no `stack`, as the logged error, as a cause and as an aggregate member. It could be written as `SanitizeFailed`, which lost both.
- An `Error` written as data reads a `stack` that is not an own enumerable field once. A getter was read twice there and its second answer was written.
- Redaction and the level of each destination now call the `WeakMap`, `WeakSet` and `Object.prototype` members captured at load.
- The size bound measures an entry with the `JSON.stringify` captured at load, and a `JSON.stringify` replaced after the load drops the record, as a replaced member of the guard's table does.

### Documentation

- The README no longer says that the built-in guard leaves out the members the redaction of names, the error-text exemption, the error parts, the mixin merge, the truncation and the bounded text call. `src/server/builtins-scan.spec.ts` holds the guard's table to the calls of the files it scans, and names with a reason each member it leaves out.

## [1.5.0] - 2026-11-28

Security advisory: [GHSA-rr35-hxxc-qv38](https://github.com/bymaxone/nest-logger/security/advisories/GHSA-rr35-hxxc-qv38).

### Breaking

- A binary value given as the message of a NestJS method such as `log`, alone, in a list or as the message of an error, is written as its size (`[Binary 42 bytes]`). Migration: convert before you log, for example `logger.log(buffer.toString('utf-8'))`.
- The failure report of a destination and the startup error of `PrettyDevDestination` write the size of a binary value thrown or rejected, or held in a text they take from the thrown error. Migration: throw an `Error` with a text message.
- When the name or message of an error holds a binary value, its first stack line can be the size, and the frames are then kept only if the stack starts with the line the engine writes; where `name` and `message` can be read but that line cannot be built, no stack is written (see the known limits in SECURITY.md). Migration: assign text to `name` and `message`.

## [1.4.40] - 2026-11-28

### Fixed

- Binary values inside error causes and aggregate members, and inside a thrown value that is not an `Error`, are now written as their size, as documented.

### Documentation

- The README states how a Buffer given as the message is written with a `msgPrefix`, and what `maxStringLength` does to binary values when every redaction is off.
- `SECURITY.md` states a known limit of `redactStrategy: 'paths'` for a binary value that a `toJSON` returns.
- The entry that said a Buffer is written as Pino writes it with every redaction off now limits this to a Buffer outside `err`.

## [1.4.39] - 2026-11-28

### Fixed

- Under `redactStrategy: 'paths'` and `err`, inside an `Error` that has a `toJSON` and holds a named field, an error with no `toJSON` below a plain object that is a cause or an aggregate member is written with its name and message, where 1.4.38 wrote `UnknownError` for an error 1.4.37 wrote.
- In the same case, a cause or aggregate member whose own `toJSON` returns a message and no `name` is written with its name when it is below a non-enumerable `cause` or `errors` of a nested `Error` that has no `toJSON`, where 1.4.38 wrote `UnknownError`. Any other such cause or member stays `UnknownError`, as in 1.4.37.

## [1.4.38] - 2026-11-27

### Breaking

- Under `redactStrategy: 'paths'`, a walked value with a `toJSON` whose own properties, at any depth, hold a key equal to the last field name of a configured path (or any key, when a path ends in `*`), or a getter, is no longer written through that `toJSON`. A value that is not an `Error` is written as the censor. Migration: log the fields you need as a plain object, for example `{ id: card.id }` instead of `card`.
- Under the same strategy, such an `Error` is written as only what both the walk of its `toJSON` output and the `errorOwnFields: 'safe'` form of it write. A value the two write differently is the censor; a key only one of them has is the censor or is omitted, as the README states. Migration: log other fields you read beside the error, or name them in `errorOwnFieldNames`.
- Under the same strategy, a path ending in `message` or `stack` counts the `message` or `stack` of every `Error` a value with a `toJSON` is or holds, and one walk reads at most 200,000 objects and fields to find a named field; past that it counts as holding one.
- Under the same strategy, a value with a `toJSON` is searched before `toJSON` runs, so a large structure behind a `toJSON` costs more per call.

### Changed

- Some errors logged under `err` now include the name and message of nested causes, matching the output under other keys (1.4.37 wrote `UnknownError`).
- Known limit: under `err`, some nested errors may be written as `UnknownError` where 1.4.37 wrote their name and message, for example an error below a plain object that is a cause or an aggregate member, or a nested error whose own `toJSON` returns no `name`.

### Documentation

- The README states the `toJSON` rule of `redactStrategy: 'paths'`.
- The OpenTelemetry example configures the file-system instrumentation with `enabled`, the option it has.

## [1.4.37] - 2026-11-27

### Breaking

- Under `redactStrategy: 'names'`, a binary value (a `Buffer`, a typed array or a `DataView`) passed to the raw logger as the merge object, or to `child()` or `setBindings()` as the bindings, is written as one field, `binary`, with its size. Migration: pass it under a key of your own in the form you want to read, for example `raw.info({ digest: buffer.toString('hex') })`.
- A `DataView` whose bytes can no longer be read, because its buffer was transferred or shrank, is written as `[Binary 0 bytes]`, as a typed array there is, where the logger writes a binary value as its size. It used to be reported as a redaction failure in some places. Migration: if you watch for `LOGGER_REDACTION_FAILED` to find such a view, check the buffer before you log it.

### Documentation

- Under `redactStrategy: 'paths'`, known limit: a `Buffer` in a message, a placeholder or bindings of the raw logger can make Pino throw a `TypeError` into the caller, with the default redact paths or with a wildcard path in `redactPaths`, and no line is written. One passed as the merge object or to `child()` is written one field for each byte. Convert it first, for example `buffer.toString('hex')`.
- The `msg` taken from an object message is escaped after `maxStringLength` cuts it, so it can be longer than the limit plus 12.
- A message written through `getRawLogger()` is not capped at 16384 characters.
- `%s` writes a Buffer as the text its bytes decode to, and `%s`, `%d`, `%i` and `%f` throw on a typed array (not a Buffer) whose bytes can no longer be read: both are Pino's own formatting.

## [1.4.36] - 2026-11-27

### Breaking

- **Behaviour change under `redactStrategy: 'names'`:** an object that Pino serializes into a raw logger message is redacted by name. By default a `Buffer` or a typed array is written as `[Binary N bytes]`, a value nested deeper than the walk reads is cut, a boxed `String` is written as a map of its indexes, a boxed `Number` or `Boolean` as `{}`, and an `Error` there with no `toJSON` keeps only the own fields a logged error keeps (`parameters`, for one, is dropped). Migration: format such a value before you pass it, for example `raw.info('digest %s', buffer.toString('hex'))`. `redactStrategy: 'paths'` writes the message as before.
- Under `'names'` with `errorOwnFields: 'safe'`, an `Error` in the raw logger message now keeps only the own fields that setting allows, and its `toJSON` is not called. No message or stack is added to it there. Under `'names'`, what a `msg` serializer of yours returns, in the module or child options, is redacted the same way: to keep the text of an `Error`, return that text. In both `errorOwnFields` modes an `Error` that cannot be read is written there as `{}`.

### Security

- **Under the default `redactStrategy: 'names'`, an object that the raw logger formats into the message with `%o`, `%O` or `%j`, or takes as the message (passed with no `msgPrefix`, or taken from `err.message`), is now redacted by name.** Pino's redact paths apply to a placeholder as before. `%s` and `%d` print what they printed before, and a string is never read.
- For the placeholders the walk composes with a member of Pino reached through `pino.symbols`. If it is missing under `'names'`, the logger refuses to start with `LOGGER_PINO_UNSUPPORTED`. Tested on `pino` 10.0.0 and 10.4.0.

### Documentation

- Under `redactStrategy: 'paths'`, what the `formatters.level` of child options returns is walked by name, and what its `formatters.log` returns goes through the record formatter of the module.
- Redacting a very large object, in bindings or in the message, takes time in proportion to what the walk reads: about 200 ms was measured for a flat object of 200,000 keys.

## [1.4.35] - 2026-11-27

Security advisory: [GHSA-2c5v-rj5q-m935](https://github.com/bymaxone/nest-logger/security/advisories/GHSA-2c5v-rj5q-m935).

### Breaking

- **Behaviour change under `redactStrategy: 'names'`:** the `bindings` formatter and the serializers receive a redacted copy of the bindings instead of your objects. In the copy a `Date` arrives as a string, a `Map` as `{}` and a class instance can arrive as a plain object, so a callback that calls a method of one of these can throw. A value in bindings of the raw logger is written as `service.child()` writes it. Migration: have the callback read the copy (a `Date` is an ISO string), or compute the value before you pass it, for example `raw.child({ at: at.getTime() })`. `redactStrategy: 'paths'` keeps your objects, but bindings are then not redacted by name.

### Security

- **Under the default `redactStrategy: 'names'`, bindings passed to `child()` and `setBindings()` on the raw logger are now redacted.** Under both strategies, so is what the `serializers`, `formatters.log` and `formatters.level` of child options return.
- Under `redactStrategy: 'paths'`, bindings of the raw logger are handled as before: Pino's redact paths apply, and your own objects reach the formatters and serializers.

### Documentation

- **The message text is not redacted by name**: a value the raw logger formats into it is not walked. The `redact` and `msgPrefix` options of a child are applied as you set them.

## [1.4.34] - 2026-11-27

No behaviour change: the published JavaScript is byte-identical to `1.4.33`, and the type declarations differ in comments only.

### Documentation

- **The redaction warning shows a call that writes the entry.** Its example used `log()`, which takes Nest's arguments and drops the message, the user id and the metadata of that call; it now uses `info()`.
- **The redaction engine is named `@pinojs/redact`**, which is what Pino depends on from `10.1.0`, in the README and the doc comments. Two comments that gave a behaviour of the engine it does not have are removed: that duplicate paths throw, and that wildcards stop at bracket-syntax keys.
- **The README paragraph on how field names are compared reads as one rule again**: it carried the clause about letters that are not ASCII twice, spliced together.
- **`maxStringLength` and `shutdown` no longer claim more than they do**, in the README and the type declarations: not every string of a record is cut, the text of an object written as the fields of an entry is, and a destination that failed to initialize gets no `onShutdown`.

## [1.4.33] - 2026-11-27

No behaviour change: the published code differs from `1.4.32` in one comment.

### Documentation

- **`minLevel` of `DefaultStdoutDestination` says what omitting it does.** The destination then receives what the module `level` lets through, and a `minLevel` below that level widens nothing.
- **The `1.4.32` entry on the README says what it filled**: gaps against the behaviour as well as against the types.

## [1.4.32] - 2026-11-26

### Documentation

- **Every log key is listed with its level and fields.** `LOGGER_BOOTSTRAP_OK` and `LOGGER_SHUTDOWN_OK` had no row, and `LOGGER_BUILTINS_REPLACED` is now listed under thrown errors.
- **The README fills gaps it had against the published types and the behaviour**, in the options, the HTTP fields, the decorators, the helpers and the destinations.
- **The row for `censorMessageText` is removed.** The method is marked `@internal`.
- **The comments on `ILogDestination` match the registry**, on write failure reports and on the shutdown budget.

No code change: against the published 1.4.31, the JavaScript in `dist/` is identical and the type declarations differ only in comments.

## [1.4.31] - 2026-11-25

### Changed

Both were measured against 1.4.30. For the input a real caller produces, the output is the same.

- **Hiding a message longer than the stack it is searched in costs more time.** The message is now cut to one character more than the stack before it is searched, so the table the search builds is bounded by the stack. Measured per call with a message of 10,000,000 characters: 0.009 ms to 1.41 ms for a concatenated message, 0.001 ms to 0.225 ms for a repeated pattern.
- **`PinoUnexpectedErrorSink` reads `error.getResponse` once.** It was read once to check its type and again to call it. An accessor that answers differently on the second read now gets the fields of its first answer.

### Documentation

- **A body parser mounted after `app.init()` does not produce a parser entry; the README said it kept the parser's message.** Measured through `NestFactory` and real HTTP, with a malformed JSON body to a route: with Nest's default parser the answer is `400` and `HTTP_EXCEPTION_HANDLED` carries `bodyParserType: 'entity.parse.failed'`; with `express.json()` mounted after `app.init()`, and with no parser at all, the route runs with no parsed body (`201`) and no `HTTP_EXCEPTION_HANDLED` entry is written. Measured with the packed library in a scratch package, `@nestjs/platform-fastify` 11.2.9 and Fastify 5.12.8: the same malformed body answers `400` and `HTTP_EXCEPTION_HANDLED` carries Fastify's own message with no `bodyParserType`, and the response the filter writes fails with `res.status(...).json is not a function`. The Fastify adapter stays unsupported, so this is a documented limit (issue #211), not a gap to close. No code change.
- **`options.level` outside the Pino levels is refused.** Measured: `'verbose'`, `'silent'`, `'FATAL'` and the number `30` each make `forRoot` throw, and `'silent'` makes `forRootAsync` throw at bootstrap; the README did not say what happens to a value outside the levels. No code change.

## [1.4.30] - 2026-11-24

### Breaking

- **`LoggerHealthIndicator.check()` answers a frozen verdict.** The result and its `details` are
  frozen, so code that adds or changes a field on the result that `check()` resolves to throws a `TypeError` in strict
  mode (and drops the write silently in sloppy mode). Migration: copy before you mutate, for example
  `const verdict = { ...result, details: { ...result.details } }`, and change the copy.
  The result also has no prototype, so `result.hasOwnProperty(...)` and a template string of it throw
  a `TypeError`, and `assert.deepStrictEqual` against a plain object fails; the same spread copy is a
  plain object, so compare or call methods on the copy. `details` is an ordinary frozen object.

### Fixed

- **A replaced `Promise.resolve`, a replaced `Promise.prototype.constructor` and a `then` planted on a
  prototype root no longer decide what the logger awaits, in the cases measured here.** Measured: with `Promise.resolve` replaced after
  the import, the health indicator answered `up` for a delivery with no healthy sink, `withTimeout` settled a
  hook that had rejected, a failed destination write was not recorded for readiness, and a late rejection of a
  tenant resolver reached the process. The sites no longer read a static of `Promise`: a promise the
  library builds comes from the intrinsic constructor (taken from an async function, so a `globalThis.Promise`
  set before the load is not it), a wait is an `await`, and the outcome of a wait is a box with no prototype.
  Before each `await` that feeds a verdict the baseline is asserted, with no call of the host between the
  check and the wait: `Promise.prototype.constructor` is the intrinsic one and no `then` sits on
  `Object.prototype`, `Array.prototype` or `Function.prototype`. A failed assertion refuses the verdict: a
  hook is reported as failed, a write is recorded as failed and reported on stderr. A `then` of
  `Promise.prototype` that a runtime wraps (a context manager) is allowed. `withTimeout` now resolves with
  nothing. A source scan fails for a new read of a static, a
  `new Promise`, `.then(`, `.catch(` or `.finally(` in `src`.
  A native promise a hook or a destination returns is waited for through the intrinsic constructor, for the
  length of one synchronous call, and is refused when it already carries its own `constructor` or `then`
  or cannot take that slot.
  Known limits: a frozen, sealed or non-extensible native promise cannot take a handler under a replaced
  `Promise.prototype.constructor` whose species throws, so a rejection of it can reach the process (a
  waited-for promise of that shape is refused instead); while a rejection is absorbed, the temporary
  `constructor` of the promise can stay if a species getter makes it non-configurable inside that window;
  code running concurrently that plants a `then` and erases it again between the check and the
  work's own settlement cannot be seen afterwards, and a dependency that reads a static inside itself is code
  aimed at that dependency, not at the logger. Code that replaces the `constructor` of `Promise.prototype`
  before this package is loaded is not detected either: the intrinsic is read from that slot at load, so
  the baseline is the replacement. These guards are best-effort hardening, not a security
  boundary: code running inside the host process is trusted (SECURITY.md, "Threat model: same-process
  code"). A descriptor read by these guards, and by the `toJSON` lookup outside `errorOwnFields: 'safe'` and the options filter, is read for
  its own `get` and `value` only, so a field planted on `Object.prototype` is not taken for one.
- **A key planted on `Object.prototype` is no option.** The options were read by property access through
  the prototype chain, so a `shouldDisableDefaultRedact: true` planted on `Object.prototype` (by a
  dependency with a prototype-pollution flaw) turned the default redact paths off, and `redactCensor`,
  `level` and the rest were read the same way. A value that only a root prototype (one with no prototype of its own, such as the
  `Object.prototype` of any realm) holds is now skipped, the options and their groups are kept in objects
  with no prototype, and so is the `service` metadata; a key the object has itself, and a getter a class
  prototype defines, still count. A built-in that the redaction reads and a program replaces after the import drops the record and redacts a URL path whole: each one in the table (`GUARDED_BUILTINS` in `src/server/utils/captured-builtins.util.ts`, held by a spec to the calls of five files: `fold-key`, `normalize-url`, `matches-exclude-path`, `sanitize-error` and `pino-factory`) is compared with the one the module loaded with. What `redact-by-name`, the error-text exemption, `redact-error-parts`, the mixin merge, the truncation and `bounded-text` call is outside the table. A value whose prototype chain does not end within the bound in `resolve-to-json.util.ts` is written as the censor. What was replaced before the import is outside this. A `get` or `set` installed with `Object.defineProperty` (an accessor, which plain assignment cannot make) is outside what this guards. A `get` or a `set` planted there no longer reaches a descriptor the logger
  defines, and options read through a Proxy under a planted accessor of the same name are refused. Pino got the same: it is handed an own value for each option it reads
  and the library does not set, and so is each entry handed to its multistream, so a planted one is not
  seen. Out of scope, because Node and Pino read them off objects this library does
  not build: keys such as `message` and `toJSON`, which the emit and `JSON.stringify` read.
  A key planted by plain assignment, so that it is enumerable, under `level`, `msgPrefix` or `levelVal`
  makes Pino throw while the logger is built, and under `levels` at the first Nest-style log call, since
  Pino assigns to its instance every key a `for...in` over its level table finds, inherited ones included;
  no option can shadow that.
- **A name spelled with symbol glyphs is read as the name.** The negative circled letters
  (`U+1F150`..), the negative squared letters (`U+1F170`..) and the regional indicators (`U+1F1E6`..)
  have no compatibility form, so the fold dropped them as punctuation and `🆃🅾🅺🅴🅽` folded to nothing
  and kept its value in clear, at every depth, in a flat header array and as a property of an `Error`.
  Each is now read as the Latin letter its Unicode name ends in. The table is generated from the
  Unicode Character Database names (`scripts/generate-glyph-letters.mjs`, with a test that holds the
  generated file to its input).
- **A key that only spells `stack` is written as a stack at the root of an entry too.** The message the
  options hide is hidden in the header of a `Stack`, `STACK` or zero-width spelling of the stack of an
  object message, as it is below the root, and in the same kind of own property of an `Error`.
- **The stack of a plain object is bounded whatever its message.** A message longer than the text limit
  made the part of the stack that is searched as long as the message, and buffering one span for every
  place a dense run matched cost memory out of proportion to the stack. A message longer than the text limit is no longer searched for:
  the stack is written as the censor, as it is for more than eight messages, and a run of overlapping
  matches is one span again.
- **A symbol that is not ASCII stands for a letter in a key.** A copyright sign, a sound recording sign,
  a multiplication sign or any other symbol of the categories `So`, `Sm` and `Sk` was dropped as
  punctuation, so `℗assword`, `©ookie` and `tok℮n` kept their value in clear. Each now stands for nothing,
  one or two characters of a name, where a value is hidden, which hides the value of those keys and of a
  short key that holds such a symbol (over-hiding is the price, as for a letter of another script). Dashes
  and spaces are still dropped, and the keys the entry owns are still compared exactly.
- **An own enumerable `stack` of an `Error` is written as a stack.** The message the options hide is hidden
  in it like in any key that spells `stack`.
- **The stack keys at the root of an entry are capped like those below it,** and the positional stack of
  `error(object, stack)` has the message hidden: it was attached after the message was hidden.

### Changed

- **A `redactPaths` entry is at most 256 characters.** A longer one is refused at startup by the name
  of the option and its index (`options.redactPaths[i] must be at most 256 characters`), without echoing
  it, where earlier releases accepted it and the application started. This holds for every strategy.
  **Apply to a consumer:** an
  entry over 256 characters now refuses boot; shorten it.

## [1.4.29] - 2026-11-21

### Fixed

- **Only the key `message` is left to the serializer of `err`.** A field of the object under `err` that
  only spells it (`Message`, a zero-width character inside it, a look-alike letter) is a field like any
  other and is hidden when `message` is a name to hide.
- **A configured name hides a field however its key is spelled.** The names of `redactPaths`, the
  default names and the leaves of a configured path were compared with a key by exact name, in lower
  case, so a field spelled with a zero-width character, a soft hyphen, a byte order mark, fullwidth
  letters, a no-break space, a tab, a trailing space, a Cyrillic letter, a combining mark, a dotless
  `i` or a separator (`api_key`, `api.Key`) was written in clear under `redactStrategy: 'names'`. Both
  sides are now folded with the folding the library's own keys use (separators folded too), also for the
  header names of a flat `rawHeaders` array. A name that is another word (`apiKeys` for `apiKey`) is
  still another name. Every character that is not a letter or a digit is dropped from both sides (so
  `x\u2011api\u2011key`, `access\u2010token`, `api\u2212key` and `pass:word` are `xapikey`, `accesstoken`, `apikey`
  and `password`), and every letter that is not ASCII and that the look-alike list does not read as one Latin letter
  stands for one or for two letters of a name (`ß`, `ꜷ` and `ꝏ` are two; a capital Cyrillic or Greek i,
  drawn like an `I` and an `l`, is one): a key with such letters is hidden by any name it matches
  everywhere else, which can hide the value of a key that only shares a name's ASCII letters and a
  compatible length. The rule holds for a key made only of letters of another script too, as long as it
  is no longer than the longest name: a spelling of `token` in Cyrillic and Armenian letters is hidden,
  and so is a short field written in words of another script, which is the price of never letting a
  spelling through. A key longer than every name is never taken for one (a configured name written in
  that script still matches itself exactly), and a key with more candidate names of a compatible length
  than a bound is hidden without being compared. This is for hiding a value only: the keys the entry owns, the keys
  its derived fields use and the keys of the mixin are compared exactly after folding, so a caller
  field written with such letters is not dropped for resembling one of them. Under `redactStrategy: 'paths'` the paths are matched exactly by `fast-redact`
  and are not folded.
- **The stack header is hidden against every key that spells `message` or `stack`.** An object with
  `{ message: 'x', Message: secret, stack: 'Error: secret' }`, or a `stack` beside a `Stack`, kept the
  secret in a header: only the first key that spelled the name was read. Every one is read, once, and
  every distinct text is hidden in every stack, longest first. The 1.4.27 line "whatever the case or
  the look of the two keys" held for a single key of each name only.
- **More characters that print as nothing, and more letters and dots drawn like another, are read
  through:** the Hangul fillers and the blank Braille pattern, the characters drawn like a full stop
  (`U+3002`, `U+00B7`, `U+22C5` and others) and a few more letters drawn like a Latin one, in the
  comparison of the derived keys, of the owned keys and of the configured names. The list of drawn
  letters is a list, not every look-alike Unicode has.
- **A message the options hide is hidden wherever a stack repeats it.** Only the header of a stack was
  rewritten, so a library that appends `Caused by: Error: <message>` left the text readable in the first
  16 KiB of `err.stack`, of the stack of a cause and of `exception.stacktrace`. Every occurrence of the
  message in the part of the stack that is read is replaced now, for an `Error`, an `Error` whose name is
  not text, a cause and an object that is no `Error`. A message short enough to appear in a frame is
  replaced there too.
- **The `stack` of an object that is no `Error` is bounded and scrubbed at any depth.** A nested plain
  object with a `stack` was written whole, up to its full length and with its dependency frames and
  control characters. It is read up to the same bound as the stack of an error, written without
  `node_modules` frames and with control characters escaped, and cut at the text limit with the suffix.
  The name and the message of such an object are still written as given.
- **The search for hidden messages in the stacks of one object is bounded.** An object with more than
  eight distinct messages under keys that spell `message`, or more than eight keys that spell `stack`,
  has every stack written as the censor instead of searched, so a payload of thousands of look-alike
  keys cannot stall the event loop.
- **A list option whose length is not a count is refused.** A Proxy that reports `-1`, `NaN`, `1.5` or
  an infinite length was read as empty; it is refused by the name of the option.
- **A list option is capped at 10,000 entries.** `redactPaths`, `errorOwnFieldNames`, `destinations`,
  `http.excludePaths` and `http.secretPathSegments` longer than that are refused at startup, by the
  name of the option, before an element is read; a length a host reports as a billion no longer
  allocates.

## [1.4.28] - 2026-11-21

### Fixed

- The options are read once: the snapshot that passes validation is the one the defaults are made from,
  including the `service` metadata, each list (`redactPaths`, `errorOwnFieldNames`, `destinations`,
  `http.excludePaths`, `http.secretPathSegments`, read element by element) and the `serializers` table.
  A getter or a Proxy that answered differently on a second read could pass the validator and then
  change, and the module builder now receives the same copy.
- The derived keys (`exception.type` and the others) are compared with the same folding as the other
  owned keys, with the separators kept: a variation selector, a line or paragraph separator, a
  combining mark or a lookalike letter no longer lets a spelling of them through; `exception_type`,
  `exceptionType` and `errorType` are still the caller's.
- Searching the stack of an error whose `name` is not text for its message is bounded by the part of
  the stack the scrub reads, and nothing beyond that part is kept.

## [1.4.27] - 2026-11-21

### Fixed

- An option the host supplies that throws when it is read (a getter, a Proxy trap) now ends `forRoot` and
  `forRootAsync` with `[BymaxLoggerModule] options could not be read`, and the error the host threw is its
  `cause`. Before, the host's own error left the module. The refusals of the options themselves (`[BymaxLoggerModule] options.<path> ...`) are
  unchanged. Each redaction option (`redactPaths`, `redactCensor`, `redactStrategy`,
  `shouldDisableDefaultRedact`) is read by name, so it takes effect whether it is a property, a
  non-enumerable getter, a get-only Proxy or a class getter.
- The message of an object that is no `Error`, below the top level of a log record, is hidden in the
  header of its `stack` as it is in its `message` field, whatever the case or the look of the two keys (`Message`, `STACK`).
- A `name` that holds an object, an array or a function is hidden with the message (it may carry
  anything), in the stack header and under `error.type`; a number name is kept.
- The derived keys (`exception.type`, `exception.message`, `exception.stacktrace`, `error.type`, ...) are
  owned as they look in a viewer: a spelling that differs only in case, in white space or zero-width
  characters, or in fullwidth forms is owned too. `errorType`, `exception_type`, `exceptionType` and
  `event.name` are other keys and are kept.

### Known limits

- An object whose `toJSON` returns a `message` that is not text and a `stack` that carries a secret which
  is not the message text has no text to match: the stack header is written as the object gave it. Put
  such a secret under a name in `redactPaths`, or keep it out of the `stack`.

### Changed

- The benchmark of the object message states its margin: the floor is 0.20 and the measurement ranges
  from 0.38 to 0.47 with the load of the host.
- `pnpm check:property-path` also refuses a variable, a concatenation or a template with a
  substitution as the argument of `toHaveProperty`, and a call with a space before the paren; a key is
  written as an array, `toHaveProperty([key])`.

## [1.4.26] - 2026-11-21

### Fixed

- **An `Error` whose `name` is not text is read as an error.** A number, an array or an object in
  `name` made the error pass for an unknown value: the line's `msg` was `String(error)`, with the
  message in it, and `err` was not written, so a `message` named in `redactPaths` hid nothing. The
  error is read as one, its name is `Error`, and its message is hidden like any other.
- **The name of an `Error` under a key of your own is censored like the name of `err`.** With
  `redactStrategy: 'names'`, `{ error: new Error(x) }` wrote `error.name` and `error.type` as they
  were while the message and the stack were hidden. A name that is text now passes the censor of the
  message there too, and a name that reads as a name stays.
- **The message in the `stack` of an object message is hidden.** `logger.warn({ message, stack })`,
  where the object is no error to the library, wrote its `stack` as given, so a `message` named in
  `redactPaths` stayed in the stack. The header of the stack, everything before the first frame, is
  now censored as the first line of `err.stack` is, every time the message appears in it and across
  the lines of a message that has several; the frames below it are the stack's own text and are not
  read for values.
- **More spellings of a key the logger writes are dropped.** Combining marks (an accent on the `e` of `traceId`), control
  characters (NUL), the dotless `ı`, the small-capital letters (`ᴛʀᴀᴄᴇ_ɪᴅ`) and the Greek epsilon are
  read through. The keys the logger derives from an error on an entry, `exception.type`,
  `exception.message`, `exception.stacktrace` and `error.type`, are owned, by their own spelling: a
  field of yours called `exceptionType` is still yours, and so is `event.name` on a call that has no
  log key.
- **A lone surrogate in a log message or a stack is escaped** (`\ud800`), as the control characters
  are, so it cannot reach a terminal as a replacement character that hides what came after it.
- **The stack of an error is read once** for `exception.stacktrace`, where a getter of the caller's
  was read twice.

- **The message in the `toJSON` result of an `err` is hidden in its stack header under `redactStrategy: 'names'`.**
  When the value under `err` returned an error-shaped object from its `toJSON` (a `name`, a `message`
  and a `stack` that opens with it), the walk followed the `toJSON` and replaced the `message` before
  the serializer of `err` ran, so the first line of `err.stack` and of `exception.stacktrace` kept the
  text that `message` hid. The `message` of any object under `err`, when it is text, is now left to the
  serializer, as that of an error-shaped object is; a list under `err` and a `message` that is not text
  keep the names. The frames of a stack are
  the stack's own text and are not read for values.

### Added

- The benchmark gates the cost of an object message: it must keep 0.20 of the throughput of a string
  line on the shipped configuration (measured 0.46 to 0.47 on a quiet host and 0.38 to 0.42 on a loaded one, on 1.4.24 and 1.4.25). A change that makes
  the object form cost more than 5 times a line fails the job.
- A check (`pnpm check:property-path`, part of `pnpm lint`) fails on a `toHaveProperty` call that takes a
  string with a dot: Jest reads it as a nested path, so a negative assertion on a key such as
  `exception.stacktrace` could never fail. The key form is `toHaveProperty(['exception.stacktrace'])`.

## [1.4.25] - 2026-11-20

### Fixed

- **The name of an error is censored when it is text.** `err.type`, the stack header, `exception.type`
  and `error.type` wrote the `name` of an error as it was, so a value placed in `e.name` was written
  next to a `message` the options hid. A name that reads as a name (identifier-shaped, at most 64
  characters: `TypeError`, `pg.DatabaseError`, `E_TIMEOUT`) is kept, so the types an alert groups by do
  not change; any other passes the censor of the `message` of an entry. A secret written as a short
  identifier in the name is not found by its shape: that is the limit, and a value belongs in a field
  whose name `redactPaths` covers. The line a failed destination writes follows the same rule.
- **The message of an error-shaped object is hidden in its stack under `redactStrategy: 'names'`.**
  `logger.error({ name, message, stack })` wrote `message` censored and kept it in the first line of
  `err.stack`. The walk of the record now leaves the `message` of that object to the serializer of
  `err`, which censors it in the stack header, while a `stack` that `redactPaths` names is still
  hidden whole, in every field derived from it. A host that serializes `err` itself still receives
  the censored message.
- **`exception.stacktrace` is hidden as `err.stack` is.** With `errorFormat: 'semconv'` or `'both'`, a
  `stack` that `redactPaths` names hid `err.stack` and left the full stack in `exception.stacktrace`.
  It is now the censor there too. The field is written for what `err` is written for, a value whose
  `name` and `message` are text: an object with no `name`, or with no `message`, gets no
  `exception.stacktrace`, as it gets no `err.stack`, and the secret in its first line no longer
  reaches the field.
- **More spellings of a key the logger writes are dropped.** The comparison reads through white
  space, characters that print as nothing (zero-width, soft hyphen, byte order mark), the
  compatibility forms Unicode defines (`ＲequestId`, `ſpan_id`, `TRACEİD`) and a short list of Cyrillic
  and Greek letters drawn like a Latin one (`rеquestId`), and `service_name`, `service-version`,
  `service.instance_id` and `deployment_environment_name` are the dotted resource keys. A key such
  as `service_tier` or `services` is still yours. A letter of
  another script that looks like a Latin one and is not on the list is kept: the list is not every
  lookalike Unicode has.

### Changed

- **The README states what an object message costs.** It said about 1.8 times a string line. Measured
  on the shipped build, three runs of 200,000 calls: a string line 1.2 µs, a structured call with
  `meta` 3.9 µs, an object message 3.3 to 3.8 µs, which is 2.8 to 3.1 times the string line and the
  same work as `meta`. The code did not get faster or slower for this: the sentence did. Where the
  cost goes: an object message is walked as a structured call is (the owned keys are compared with
  the payload, the fields are redacted and the text of the entry is finished), so it costs what the
  same call with `meta` costs. It is not cut because the extra work over
  a string line is the work that hides a value and drops a forged key.

### Documentation

- The README states the contract of `timestamp` (the value is converted with `String()` and written as
  the JSON string `time`; a function that throws makes the log call throw), says that `OTEL_SERVICE_NAME`
  and the name and version of `OTEL_RESOURCE_ATTRIBUTES` never apply to the required `service.name` and
  `service.version`, describes what `LoggableRequest` and `LoggableResponse` carry and where the `userId`
  of an HTTP entry comes from, adds a table of the application helpers (`useNestLogger`,
  `useRequestContext`, `applyAccessLog`, `applyRequestIdMiddleware`) with when to call each and what
  fails or stays silent, says what the log key regex accepts and that the library does not check a key
  at run time, and states what the health indicator needs and where its `down` stops.

### Documented limits

- `logger.error('text ' + secret, error.stack)` (the NestJS `(message, stack)` form) writes both
  strings as given: a string is never read for a value, and a stack string is not an `Error`.
- Under `redactStrategy: 'paths'`, an `Error` held under a key of your own (`{ error: new Error(x) }`)
  is data of the record and is matched by the paths you wrote; its `message` and `stack` are hidden
  only when a path names them.
- An error name longer than 16,384 characters is cut to that length before it is read, and the stack
  header keeps the first 16,384 characters of it as written, while `err.name` and `err.type` are
  censored. Keep a value out of a name of that length by putting it in a field that `redactPaths` covers.

## [1.4.24] - 2026-11-18

### Breaking

- **A key that only spells a key the logger writes is dropped, like the key itself.** 1.4.23 dropped
  the owned keys and let the logger's value win over a payload key of the same name, but a payload key
  that spelled one differently was written beside it: `trace_id`, `trace.id` or `TraceId` next to
  `traceId`, `request_id` or `request.id` next to `requestId`, `Level` or `log_key` next to `level`
  or `logKey`. A backend that normalises field names reads those as the same field, so a line could
  still be attributed to another request or trace. The case and the separators `_`, `.` and `-` are
  now folded when names are compared, and a spelling of an owned key is dropped from `meta` and from
  an object message, and a spelling of a key the request context or the active span writes on that
  call is dropped from the payload of `meta`, of an object message and of the raw Pino logger. A key
  that is not a spelling of one (`trace_ids`, `levels`, `my_trace`) is kept, and outside a request or
  a span, where the logger writes no such key, a `request_id` is the payload's own field. **Apply:**
  nothing is required; search the `meta` of your calls and your object messages for a field whose
  name, with the case and the `_`, `.` and `-` removed, is `level`, `time`, `msg`, `service`,
  `deployment`, `logkey`, `userid` or `context`, or that starts with `service.` or `deployment.` in
  any case (`Level`, `time_`, `log_key`, `Context`, `user_id`, `user.id`, `Service.x`): it is no
  longer written on any call. Inside a request or a span the same holds, in `meta`, in an object
  message and in the payload of the raw Pino logger, for the spellings of the keys the logger writes
  there (`request_id`, `tenant_id`). Rename those fields (`severity`, `elapsedMs`,
  `legacyRequestId`, `legacyUserId`).

- **The lines the library writes about its destinations are library text, with the error of the host
  in `err`, and that error's message is censored.** The lines of `LOGGER_DESTINATION_WRITE_FAILED`
  and `LOGGER_DESTINATION_INIT_FAILED` (a failed `onInit`, a failed `onRegistryReady`) put the name
  of the destination in their `msg`, for example
  `Log destination "audit" failed to write; the entry was dropped`. `msg` is now library text with
  no name in it (for a write, `A log destination failed to write; the entry was dropped`) and the
  name is in `destination` alone. A failed `onShutdown` was
  written as a text line,
  `[DestinationRegistry] Shutdown failed for "audit": <the stack of the error>`, which put the whole
  stack of a host error on stderr outside any censor. It is now a JSON line like the others, under a
  new reserved key, `LOGGER_DESTINATION_SHUTDOWN_FAILED`, with `destination`, `err` and a constant
  `msg`, and its stack is not written. The message of the error in `err` of these lines, of
  `HTTP_UNEXPECTED_ERROR_DROPPED` and of `LOGGER_OTEL_API_BROKEN` was bounded and escaped only; it
  now also passes the censor of the message of an entry (`redactPaths` and `redactCensor`, under the
  name `message`, whatever the strategy), so a credential in an address a driver could not reach is
  no longer written. A censor that cannot answer leaves the line with an empty message. The other
  text lines on stderr (the entries dropped for a full queue, the totals at shutdown, the spent
  shutdown budget) carry counters and the escaped name of a destination, and are unchanged.
  **Apply:** an alert or a search that matches the old text must match the `logKey` and the
  `destination` field instead: `LOGGER_DESTINATION_WRITE_FAILED` and `LOGGER_DESTINATION_INIT_FAILED`
  as before, and `LOGGER_DESTINATION_SHUTDOWN_FAILED` for a failed shutdown, which a match on
  `Shutdown failed for` no longer finds, and a log shipper that read that line as text now receives
  a JSON entry with `level: "error"`. The stack of the error is no longer written there: if you need
  it, log it in your own `onShutdown`. If you list the reserved keys (a dashboard filter, an
  allow-list), add the new one. A `message` in `redactPaths` now also hides the message of the error
  in these lines.

### Added

- **The logger counts what it cuts and what its destinations refuse.** `LOGGER_OBSERVABILITY_TOKEN`
  provides an `ILoggerObservability`: `truncatedTotal(reason)` (the fields cut or replaced for a size
  bound, with `reason` of `'max_entry_size'` or `'max_string_length'`), `destinationErrorTotal()` (the
  writes the destinations refused) and `deliveryState()` (how many destinations finished their
  `onInit`, how many of them failed it, how many refused a write or had an entry dropped, and whether
  one is healthy). The types `ILoggerObservability`,
  `DeliveryState` and `TruncationReason` are exported with it. Nothing changes for a host that does
  not read them.

- **A new `@bymax-one/nest-logger/observability` subpath publishes the counters as Prometheus
  metrics and the delivery state as a readiness check.** `BymaxLoggerObservabilityModule` provides
  `LoggerMetricsContributor`, which registers `bymax_logger_entries_truncated_total{reason}` (with
  `reason` of `max_entry_size` or `max_string_length`) and `bymax_logger_destination_errors_total` on
  the registry `@bymax-one/nest-core` serves, and `LoggerHealthIndicator`, named `logger`, which is
  `up` while at least one destination is healthy. `@bymax-one/nest-core` (`^1.6.10`) and `prom-client`
  (`^15`) are optional peer dependencies, imported only by this subpath; the main entry needs neither. **Apply:**
  nothing is required; to publish the metrics, install the two peers and import
  `BymaxLoggerObservabilityModule` next to `BymaxLoggerModule`.

#### Apply to a derived backend

Nothing is required. A derived backend that builds the Pino instance itself through
`buildPinoInstance` passes its `DestinationHealth`, which now counts; one that provides its own
`LOGGER_OBSERVABILITY_TOKEN` must return the three methods of `ILoggerObservability`.

`PinoLoggerService` gains one private member, `errorText`, and one public method,
`censorMessageText(text)`, in its declaration. A subclass that defines a member of either name no
longer compiles against it: rename yours. Nothing else about its
constructor or its public methods changes. A service you build by hand over a Pino instance you built
yourself censors the text of an `Error` with its own redactor, as it does the text of an object
message; over a Pino instance from `buildPinoInstance` it uses the function the factory leaves on
that instance, which also covers `redactStrategy: 'paths'`. The merge of the request and trace keys
that `buildPinoInstance` installs, and the owned-key guard of the service, now compare names with
their case and the separators `_`, `.` and `-` folded, and the `err` serializer and the derived
`exception.*` fields it builds censor the message where it opens a stack; nothing is required beyond
what the Breaking entry above says.

### Fixed

- **The text of an entry that comes from an `Error` is censored like `err.message`.** The text of
  `error(err)`, `errorStructured(key, err)` and `warn(err)` (and `log`, `fatal`, `debug`, `verbose`
  with an `Error`) is the error's `message`, and it was written as it was while the field
  `err.message` was censored, so `redactPaths: ['message']` left the secret in `msg`. It is now
  censored under the name `message`, also with `redactStrategy: 'paths'`. It is still capped at
  16 KiB like every log message and not cut at `maxStringLength`, which does not apply to the log
  message. The same text is censored where it opens the stack: in `err.stack`, in the stack of each
  `cause` and of each of the `errors` of an `AggregateError`, and in `exception.message` and
  `exception.stacktrace` with `errorFormat: 'semconv'` or `'both'`. It is replaced where the engine
  writes it, right after the first `: ` of the first line (or at the start, for an error with no
  name), by an exact comparison there, never by a search and never by a pattern built from your
  text, so an error whose name repeats or contains its message is censored in the message and not
  in the name, and so is a message that wraps another error with its frames. It holds for an `Error`,
  a subclass and an `Error` of another realm, and for a message with a control character, which the
  stack escapes. A stack whose header is not in the default form loses its frames when its message
  is censored: it becomes its name, if any, and the censored message, as what it holds may be the
  secret too. A stack of a message that nothing censored is not touched. **What this covers,
  precisely:** redaction works on field names, so it covers a field and the text copied from a named
  field (the `message` or `event` of an object message, and the `message` of an `Error` where it
  appears as the text of the entry, in its stack and in the derived `exception.*` fields); it never
  reads the content of a string, so a text a caller passes as a string, such as
  ``logger.warn(`card ${number}`)``, is written as it is, and a secret that an error carries in
  another field (a `code`, an own property) is covered only by the name of that field. 1.4.23 said a
  secret in `event` or `message` does not reach `msg`; that holds for the text of an object message
  and, from this release, for the message of an `Error`, and for no other source of the text. **Apply:** nothing is required; a log search that relied on finding a
  censored value in the `msg` of an `Error` no longer finds it.
- **The derived exception fields are bounded by `maxEntrySizeBytes`.** With `errorFormat: 'semconv'`
  or `'both'`, `exception.type`, `exception.message`, `exception.stacktrace` and `error.type` were
  cut only by the fixed 16 KiB text cap, so with `maxEntrySizeBytes` set below the 64 KiB default
  each could be larger than the ceiling that bounds a serializer's output. Each
  is now cut to `maxEntrySizeBytes` UTF-8 bytes, ending in `…[truncated]` (omitted under a 14-byte ceiling), at a character boundary.
  **Apply:** nothing is required; a query that reads the full message or stack of a very long error
  through these fields gets the cut text when the ceiling is lower than the error, so raise
  `maxEntrySizeBytes` if you need more of it.
- **A serializer output that `JSON.stringify` cannot measure is bounded.** A value with a reference
  back to an ancestor, or a `BigInt`, passed the size ceiling unmeasured, so a huge one reached the
  line. It is now measured as it is written (a cycle as `"[Circular]"`, a `BigInt` by its digits) and
  truncated when over the ceiling; a repeated reference without a cycle is counted every time it is
  written. **Apply:** nothing is required; an alert on `LOGGER_ENTRY_TRUNCATED` now also fires for
  these values.
- **A serializer that is itself `undefined` is refused with its type.** `serializers: { a: undefined }`
  said `options.serializers must map every serializer key to a function` and no more; it now ends in
  `Received undefined`, as the other refused members do. **Apply:** code that matches the text of
  that refusal exactly matches the new one.

### Documentation

- **The README says what a call costs.** A string line, a structured call and an object message
  are timed in its Performance section, with the cost of comparing the names of a payload with the
  keys the logger writes.
- **The README names every export of a public subpath.** Some exports of the root entry and one of
  `/shared` (the option and context types, the metadata key of the deprecated `@LogContext` and the
  `ReservedLogKey` union) were never named in it; an "Option and context types" table describes
  each, and a spec reads the barrels through the TypeScript compiler and fails when an export is
  missing, so a new one cannot ship unnamed.
- **The size measurement is said to count a shared sub-object once per reference.** A sub-object that
  several parents share is measured, and written by Pino, once for each reference, so a graph in
  which large sub-objects are shared widely costs time and size in proportion; keep such graphs out
  of the log.

## [1.4.23] - 2026-11-17

### Breaking

- **A payload cannot replace the correlation keys the logger writes from the request context and
  the active span.** A `requestId`, a `tenantId` or another key of the request
  context inside a request, or the trace fields under an active span (`traceId`, `spanId`, `traceFlags`, or the names you set in `otel`,
  or `trace_id`, `span_id` and `trace_flags` with `fieldFormat: 'snake_case'`) carried by an
  object message, by the metadata of a structured call or by the raw Pino logger replaced the
  value the logger had written, so a line could be attributed to another request, tenant or trace.
  The logger's value now wins, except `userId`, which a structured call names as an argument and which keeps winning over the one of the request context; a key the logger does not write, including a `requestId` outside any
  request, is kept as the payload has it, and a key the logger leaves `undefined` does not erase the payload's own value. The merge also drops the payload's own `__proto__` key and its symbol keys, which `Object.assign` used to copy. **Apply:** nothing is required; code that set one of
  these keys on purpose inside a request to override the context no longer gets that, so set it in
  the request context instead (`LogContextService.run`).
- **A key the logger writes itself can no longer be replaced from `meta` or from an object
  message.** `level`, `time`, `msg`, `service`, `deployment`, `service.*` and `deployment.*`, in the metadata of `info`, `warnStructured` and
  `errorStructured`, were written as a second key of the same name, and a reader that keeps the
  last of a repeated key saw the caller's `level`, `service` or environment. They are dropped from
  the metadata and from an object message, as `logKey`, `userId` and `context` already were.
  **Apply:** nothing is required; a field you named `level`, `time`, `msg`, `service` or
  `deployment` in `meta` is no longer written, so rename it (`severity`, `elapsedMs`, `detail`,
  `owner`, `rollout`).

### Fixed

- **A plain object passed as the message of `log`, `warn`, `error`, `debug`, `verbose` or `fatal`
  is written as the fields of the entry.** `new Logger('Queue').warn({ event: 'QUEUE_DRAINED',
jobs: 7 })` through `app.useLogger(app.get(PinoLoggerService))` wrote `msg: "[object Object]"`
  and every key was lost. The
  keys are now fields of the entry, through the same redaction and `maxStringLength` pipeline as
  any other field (a `password` is censored, a long string is cut), the entry text is the
  object's `message` string, else its `event` string, else empty, and the keys the logger
  owns are dropped from the object as they are from `meta`. The text is censored under the names of
  the field it came from, also with `redactStrategy: 'paths'`, so a secret in `event` or `message`
  does not reach `msg`, and it is cut at `maxStringLength` like the field, within the 16 KiB cap that bounds every log message. A serializer keyed `event` or `message` shapes the field and not `msg`; redaction by name is what covers the text. An `Error`, and an object shaped like one, keep their own error-only path,
  and a value that is not plain (a class instance, an array) is still written as its string form.
  **Apply:** code that logged an object and got `[object Object]` now gets its fields; a
  dashboard or an alert that matched `[object Object]` in `msg` matches the `event` or `message`
  text instead.
- **An option that holds `undefined` or `null` is read as not set, in the options and in every
  group.** An `undefined` in a group replaced its default in the spread that merges the two, so `shouldCaptureExceptions: undefined` stayed
  `undefined` and not the default `true`, and a `null` anywhere was refused as a value of the wrong
  kind. Each known key is read by property access, so an `http` or `otel` group written as
  a class instance whose values are getters on its prototype is honored; the spread that merged it skipped them and
  the default won. `false`, `0` and `''` are values you set and are judged as before, and `service`
  is still required: a `null` or an `undefined` service says `options.service is required`, where
  1.4.22 said `must be an object. Received null` for `null`. **Apply:** nothing is required; code
  that relied on a `null` option being refused, or on an explicit `undefined` in a group replacing
  its default, no longer gets that.
- **A refusal does not print the key of a serializer, and names the type of an `undefined` list
  member.** The refusal of a serializer that is not a function now says
  `options.serializers must map every serializer key to a function`, followed by the type
  received (a member that is itself `undefined` keeps no type), where it printed the key the caller chose, and a member of `redactPaths`,
  `errorOwnFieldNames`, `destinations`, `http.excludePaths` or `http.secretPathSegments`
  that is `undefined` is refused as `Received undefined`, where it had no
  type. **Apply:** code that matches the text of the serializer refusal matches the new one.
- **The censor rule holds when the logger is built from resolved options.** A `redactCensor` longer
  than `maxStringLength` was refused only by `validateOptions`, so a derived backend that built
  `ResolvedBymaxLoggerModuleOptions` itself and called the factory that builds the logger skipped it,
  and its censor would be cut. The factory refuses it with the same message. **Apply:** a derived
  backend that builds the resolved options keeps its censor within the limit.

#### Apply to a derived backend

`PinoLoggerService` gains two private members, `nestStyleMessage` and `censorText`, in its
declaration. A subclass that defines a member of either name no longer compiles against it: rename
yours. Nothing else about its constructor or its public methods changes.

A service you build by hand over a Pino instance from `buildPinoInstance` censors and cuts the text
of an object message with the function the factory leaves on that instance; over a Pino instance you
built yourself, it falls back to its own redactor and applies no `maxStringLength`. That function is a property of the instance under a symbol key, so `getRawLogger()` returns an instance that carries it. Code that calls
`buildPinoInstance` gets the merge in which the keys the logger writes from the request context and
the span win over a payload, and the owned-key guard applies to the metadata and to an object message
of every method of the service; nothing is required beyond what the Breaking entries above say.

## [1.4.22] - 2026-11-17

### Breaking

- **`maxEntrySizeBytes` is at most 2147483647.** A value such as `2 ** 53` or `1e300` was accepted
  and could never be reached by an entry. `forRoot` now rejects it with
  `options.maxEntrySizeBytes must be at most 2147483647`.
  **Apply:** pass a ceiling of at most 2147483647 bytes; the default and every value up to that are
  unaffected.

- **A `maxStringLength` outside 64 to 2147483647 is refused.** 1.4.21 did not read an option of that
  name, so a key `maxStringLength` was ignored whatever it held. It is validated at startup now
  (`options.maxStringLength must be an integer from 64 to 2147483647`), and a value such as `10`,
  `64.5` or `'100'` stops the application from starting. **Apply:** remove the key, or give a whole
  number of characters from 64 up to 2147483647.

### Added

- **`maxStringLength` bounds the length of every string of a log record.** A string under a metadata
  key is the caller's own data and was written as given, so one value of a megabyte made an entry of
  a megabyte. With `maxStringLength` set, a string longer than the limit is cut to that many
  characters (a cut never splits a surrogate pair) and ends with `…[truncated]`. It is an integer
  from 64 to 2147483647 and it is off until set. The cut runs after
  every redaction rule and before the event name and the exception fields are written, so it cannot
  cut a string before a rule that needs the whole of it.
  It applies at any depth, and not to a key, a value that is not text, the log message, the
  `logKey`, the bindings of a logger, or anything under a key that has a serializer (`err` and the
  keys of `serializers`). The event name and the `exception.*` and `error.type` fields the library
  writes are added after the cut, so the limit does not apply to them, and the exception fields among them keep the cap of
  16384 characters they had in 1.4.21. An `Error` placed in the metadata under any
  other key is data of the record when the cut runs, and its message and stack are cut like any
  other string. The names left whole are matched on the root key, so a key of your own named like a
  serializer key is left whole too. A `userId` longer than the
  limit is cut like any other string. A `redactCensor` longer than the limit is refused at startup,
  so a censor is never cut. Setting the option makes the record walk run even when no field name is
  covered (`shouldDisableDefaultRedact: true` and no `redactPaths`), and the walk writes a boxed
  `String` or `Number`, a `Buffer`, a `Uint8Array` and an `Error` in the metadata as the default
  redaction already does: a two-byte `Buffer` is written as `[Binary 2 bytes]` and not as
  `{"type":"Buffer","data":[104,105]}`, while a boxed `Number` is written as `{}` and a boxed
  `String` as a map of its indexes (`{"0":"a","1":"b","2":"c"}` for `new String('abc')`), as the
  default redaction writes them.

### Changed

- **The steps of `PrettyDevDestination.onInit` are module functions, not methods.** 1.4.21 split
  `onInit` into the private methods `refuseInProduction`, `buildTransform` and `initFailure`, which
  `onInit` called through `this`. A subclass written without the type check, as JavaScript is, that
  defined a member with one of those names had it called in the place of the step. The steps are now
  functions of the module, so no member of any name replaces them, and the three declarations leave
  the `.d.ts`. Behavior is otherwise unchanged.

- **A refused option names the type of the value it received and never quotes it.** The message
  used to end in `Got: "3"` for a string and in `String(value)` for a number, a boolean, a bigint or a
  Symbol, so a token typed into the wrong field, or a Symbol with a description, reached the bootstrap
  log. It now ends in
  `Received a string`, `Received a symbol`, `Received an object` and so on, and prints a value only
  when it is a finite number (`Received the number 63`). The refusals that bypassed the shared path
  and printed `String(value)` (`level`, `redactStrategy`, `resourceFormat`, `errorFormat` and
  `eventNameField`) go through it too. A `service` that is not an object, including `null`, `0`,
  `false`, `''` and `NaN`, is now refused as `options.service must be an object. Received …`:
  1.4.21 said `options.service is required` for a falsy one and blamed `service.name` or `service.version` for any other,
  and only an undefined `service` keeps `options.service is required`. **Apply:** code that matches
  the text `Got:` of a refusal matches `Received` instead; apart from that and `service`, the
  option's name and the rule are unchanged. Three refusals had no suffix at
  all (a `service.name` or `service.version` that is not a non-empty string, and a
  `maxEntrySizeBytes` of 0 or less) and now end in `Received <type>` too, so an exact match on their
  whole text changes as well; a missing `service.name` or `service.version` still has no suffix.

#### Apply to a derived backend

`PrettyDevDestination`: nothing is required. A subclass that defines a member named
`refuseInProduction`, `buildTransform` or `initFailure` keeps it, and `onInit` no longer calls it.

`maxStringLength`: a configuration that already passes that key with a value outside 64 to
2147483647 must change it, because it is refused now (see the Breaking entry above); otherwise
nothing is required, since the option is off until set. `ResolvedBymaxLoggerModuleOptions` gains the key `maxStringLength: number | undefined`, so a derived
backend that builds that object itself adds `maxStringLength: undefined`; one that spreads the
result of `applyDefaults` already has it.

## [1.4.21] - 2026-11-17

### Breaking

- **`@LogPerformance(thresholdMs)` refuses a threshold that is not a finite number of zero or
  more.** `NaN` and `Infinity` made the comparison `duration > thresholdMs` never true, so slow-call
  logging was silently off, and a negative value logged every call as slow. The decorator now throws
  a `TypeError` where it is applied, at class definition. **Apply:** if a call passes a computed
  threshold, check that it is a finite number of zero or more; a literal such as `500` or no
  argument is unaffected.
- **`maxEntrySizeBytes` must be an integer.** A fraction such as `1.5` was accepted and compared as
  a byte ceiling. `forRoot` now rejects it with `options.maxEntrySizeBytes must be an integer`, as it
  does for every other size and timer option. **Apply:** pass a whole number of bytes.

### Changed

- **`PrettyDevDestination.onInit` is split into private methods.** `refuseInProduction`,
  `buildTransform` and `initFailure` now appear in the class declaration as `private` members.
  Behavior is unchanged.

#### Apply to a derived backend

Nothing is required of most consumers. A subclass of `PrettyDevDestination` that declares a member named
`refuseInProduction`, `buildTransform` or `initFailure` no longer compiles against the new
declaration; rename it.

## [1.4.20] - 2026-11-17

### Fixed

- **A `SIGTERM` no longer discards what a slow stdout reader had not yet taken.** With
  `app.enableShutdownHooks()`, Nest closes the application and then raises the signal again, which
  ends the process. The shutdown drain waited only for the module's own queue, so the bytes
  `process.stdout` still held were lost: on Linux with node 24, a reader slower than the writer
  received 739 of 30000 lines. The drain now also waits while the default stdout destination's
  `process.stdout` holds bytes, inside `shutdown.drainTimeoutMs`, and names the size in the existing
  "entries still queued" line when the time runs out. Nothing for a backend to do.

## [1.4.19] - 2026-11-14

### Changed

- The `REDACT_COMMON_FIELDS` JSDoc and the README's notes on `DEFAULT_REDACT_PATHS` said a removal
  requires a major version, which this project's versioning does not use; they now say that a name
  may be added in any release and none is removed without a recorded decision and an Apply note in
  this changelog that names the field. The lists stay append-only. Documentation only: the built
  JavaScript is unchanged and there is nothing for a backend to do.

## [1.4.18] - 2026-11-14

### Changed (Security)

- **A dotted credential in a path segment no longer reaches a log line.** A segment such as
  `ya29.<token>` (a Google OAuth access token), `v4.local.<token>` (a PASETO) or three dotted opaque
  parts was written in clear in `fullUrl`, the access-log message and the exception `url`, because the
  dots are outside the token alphabet and the whole segment never matched. Measured on 1.4.17: all of
  them in clear. A segment that holds a dot is now also judged one dot-separated part at a time, with
  the test an undotted segment already gets: 32 or more characters of the token alphabet that are not
  slug-shaped and not a UUID. The threshold is that same 32: on 7 credential shapes and 29 ordinary
  dotted values (names, versions, hostnames, file names, hashed bundle names), it catches all 7 and
  adds no false positive, where 24 would flag a 26-character ULID file name. A token part made only of
  lowercase letters and digits joined by `-` or `_` stays in clear, as an undotted one does;
  `http.secretPathSegments` closes it.
  **Apply to a derived backend:** a query or alert on `fullUrl`, the access-log message or the
  exception `url` that matched a dotted token as text now sees `:redacted` in its place. A route whose
  own segment is a name with a dot (`report.v2.pdf`, `john.doe`, a version, a hostname) is unchanged.
  If a segment of yours holds a part of 32 or more opaque characters that is not a credential, it is
  now written as `:redacted` too; keep the value out of the path or tell us the shape.

### Fixed

- **`PinoUnexpectedErrorSink` writes what nest-core 1.6.10 reports.** A window summary was
  indistinguishable from a first occurrence, so a log read two failures where five happened, and no
  line carried the exception's own `code` or `details`. The entry now has `repeated` when the report
  carries a positive whole count, `errorCode` (up to 128 characters) and `errorDetails` (censored like
  any other metadata) from the exception's response, flat or under `error`, whatever `errorOwnFields`
  says. A response that cannot be read loses those fields and the entry is still written.
  `UnexpectedErrorReport` gains `repeated?: number`. `details` is not size-capped and can carry what a
  driver put there, such as a `host:port`, so keep access to the log controlled.
  **Apply to a derived backend:** nothing to change in your code; the entry for a `5xx` exception
  has `errorCode` and `errorDetails` next to `err` when the exception's response carries them. A dashboard that grouped these entries by `err.message` can group
  by `errorCode` instead, and a window summary carries `repeated` when nest-core reports one. A sink adapter of your own that
  implements `IUnexpectedErrorSink` receives `repeated?: number` on the report and may ignore it.
- **A destination that refuses every write costs one stderr line per window, not one per entry.**
  `LOGGER_DESTINATION_WRITE_FAILED` was written for each failed entry, which under a log flood is a
  disk and CPU load of its own. The first failure is written at once and the rest of a 10-second
  window is counted into `suppressed` on the next line, as for a full queue. The destination is still
  marked as having failed a write at once, so readiness does not change, and shutdown says how many
  writes a destination failed in total when it failed more than one.
  **Apply to a derived backend:** an alert that counted `LOGGER_DESTINATION_WRITE_FAILED` lines as
  failed entries now sees one line per destination per 10 seconds. Read `suppressed` on a line for
  the failures it stands in for, and the shutdown line for the total; an alert on the presence of
  the line is unchanged.

## [1.4.17] - 2026-11-14

### Changed (Security)

- **The default redaction list now covers the credential names real systems write.** A name is
  matched as written (case-insensitively under the default `'names'` strategy), so `accessToken`
  never covered `access_token`, the OAuth wire name, and a value under it was written in clear.
  Measured on 1.4.16: `{ access_token, refresh_token, api_key, 'proxy-authorization' }` in the
  metadata of a log call reached the line unredacted. `REDACT_COMMON_FIELDS` grows from 32 to 62
  names, append-only: the snake and kebab spellings of the token, key and secret names
  (`access_token`, `refresh-token`, `client_secret`, `private-key`, `api_key`, `secret_key`, and
  the rest), `proxy-authorization`, the session-token and CSRF names (`session_token`,
  `sessionToken`, `x-csrf-token`, `x-xsrf-token`, `csrf_token`) and the snake forms of the
  password family. The lower-case `apikey` and `sessiontoken` are listed as well, because the legacy
  `'paths'` strategy is case-sensitive. A bare `sessionId` is deliberately **not** listed: it is
  often a correlation key, and a name cannot be turned off alone.
  **Apply to a derived backend:** a field named like any added name now arrives as `[REDACTED]`, so
  a query or alert that matched its value stops matching. The README's redaction table lists every
  name. A field you relied on under one of them keeps working if you carry it under a different
  key; a name that is not a credential in your system cannot be removed from the list, because the
  only switch is `shouldDisableDefaultRedact: true`, which disables all of them. Conversely, a
  session id that is a bearer credential in your system is not covered by default: add `sessionId`
  to your `redactPaths`.
  **Cost under `redactStrategy: 'paths'`:** `DEFAULT_REDACT_PATHS` grows from 165 to 315 entries,
  and that engine is slower in proportion; the default `'names'` strategy is a set lookup and is
  unchanged, and is the recommended one.

- **A credential in a path segment no longer reaches a log line.** A reset, verification or
  invitation link carries its token in the path (`/auth/reset/<token>`), where the query-string
  stripping does not reach and key-name redaction cannot censor it, because it is the value of a
  string field. Measured before this change: a 64-digit hex token and a JWT in the path were written in
  clear in `fullUrl`, in the `url` of an exception entry, and in the not-found message
  (`Cannot GET /auth/reset/<token>`). Each path segment that is a hex value of 32 or more digits, a
  JWT, an opaque token of 32 or more base64 or base64url characters, or an email address is now written as
  `:redacted`, in `url`, `fullUrl` and the not-found message, through the interceptor, the access
  log (`applyAccessLog`) and the exception filter. The rest of the route is kept, so per-route
  queries still group the requests. A slug, a snake_case name and a UUID are identifiers, not credentials, and are left as they
  are, unless a hex run of 32 or more digits sits inside them (`rst_<hex>`) (`url` still collapses a UUID to `/:id`). The new
  `http.secretPathSegments` adds your own patterns, each tested against one percent-decoded
  segment, for a token shape the built-in rules do not see (`[/^tok_/]`). `HttpExceptionFilter`
  takes the resolved options as an optional second constructor argument, so a filter you build with
  the logger alone keeps working and applies the built-in patterns.
  **Apply to a derived backend:** a query or alert on `fullUrl` that matched such a token as text
  stops matching; `fullUrl` is the raw path with the query removed and the credential segments
  replaced, not the request as received. A path your route table cannot tell apart from a token (a
  long segment with digits or mixed case that is a name, not a secret) is replaced too, and the way
  back is to carry that name in a shorter or hyphenated lowercase form.

- **A request object passed as log metadata no longer writes the credentials of the call.** Measured
  before this change: `logger.info(key, msg, userId, { req })` with a Node `IncomingMessage` wrote
  the whole object, the connection and the server included, and its `rawHeaders` array carried the
  `Authorization`, `X-Api-Key` and `Cookie` values in clear, because the array holds a value beside
  its name and not under a key. A request under the `req` key is now written as its `method`, its
  `url` (without the query, with a credential path segment replaced), its `headers` (censored by
  name) and the peer's `remoteAddress`. Anywhere else in a record, the value beside a sensitive name
  in a `rawHeaders` or `rawTrailers` array is censored. A host that registers its own `serializers.req`
  replaces the default and receives the redaction walk's copy of the request, as before, and a record
  under `req` that is not a request is written as it was.
  **Apply to a derived backend:** an entry that logged a whole request and read a field of it that
  is no longer written (`socket`, `rawHeaders`, a framework field such as `params`) stops carrying
  it. Log the field you need under its own key, or register `serializers.req`.

### Changed

- **The release workflow packs the tarball once, in a job that holds no publish credential.** The
  `build` job installs, runs the gates and packs; type resolution and the smoke test that installs
  the package into a consumer run on a copy of that tarball, and the size budget reads a `dist/`
  that the build checks is the one that was packed. The `publish` job installs nothing
  and runs no code from the package: it checks the tarball's sha256 against the one `build`
  reported and publishes that exact file with provenance. No file of the package changes with this.

### Documentation

- The README states the limits of the request serializer and of the shutdown budget.

### Fixed

- **Shutdown waits for the queue of a slow destination, and no destination hook can hold the
  application forever.** Measured before this change: a destination that takes 5 ms per write,
  given 300 entries and then `app.close()`, was told `onShutdown` before any of them had started
  (301 writes began after it). Each destination sits behind a `Writable` that holds the entries
  Pino has written and the destination has not taken, and the registry never looked at it. Shutdown
  now waits, for all destinations at once, until no queue holds an entry, then calls `onShutdown`
  in reverse registration order. An entry written during the wait extends it. The new `shutdown`
  option bounds the whole sequence: `timeoutMs` (default 10000) covers the drain and every
  `onShutdown`, so the worst case is that value whatever the number of destinations, and
  `drainTimeoutMs` (default 5000, not above `timeoutMs`) bounds the drain. When the drain ends with
  entries still queued, one stderr line names the destinations and the size of what each holds, and
  no entry content. A destination reached after the budget is spent is named in one stderr line and
  its `onShutdown` is not called. `onInit` and `onRegistryReady` had no deadline either; the new
  `destinationHookTimeoutMs` (default 10000) bounds them. An `onInit` that does not settle in time
  counts as one that threw: the destination is marked failed, skipped and reported, and if the
  abandoned call settles later the destination stays inactive and receives no write and no
  `onShutdown`. A hung `onInit` cannot be cancelled and may leak what it opened. An
  `onRegistryReady` that does not settle is reported and bootstrap goes on. Entries logged after the
  drain ended (a host that logs in its own shutdown hook) are not waited for.
  **Apply to a derived backend:** a destination whose `onInit` legitimately takes more than 10
  seconds (a slow connection) is now failed and skipped; raise `destinationHookTimeoutMs`. A
  destination with a long flush in `onShutdown` is cut off at the shutdown budget; raise
  `shutdown.timeoutMs` (and `shutdown.drainTimeoutMs`) and keep the total below the grace period your
  platform gives the process. Shutdown of a process with queued entries now takes up to the drain
  budget longer.

- **A destination, and stdout, can no longer grow the process without limit.** Measured before this
  change: 1,000,000 lines to a pipe nobody reads queued 234 MB in `process.stdout` and grew the
  process by 1.36 GB, with no signal, and a destination slower than the application queued in the
  same way. Pino does not slow down for either. The new `destinationQueue.maxBytes` (default
  33554432, 32 MiB; an integer from 1024 to 2147483647, or `0` for no bound) bounds what each
  destination may hold. Past it the NEW entry is dropped for that destination, the others still
  receive it, and stderr says so: a line for the first drop, then at most one every 10 seconds per
  destination with the name, the count and the limit and never an entry's content, and a total at
  shutdown. The count is the module's own queue plus what the destination reports through the new
  optional `ILogDestination.queuedBytes()`, which the default stdout destination implements for
  `process.stdout`. Measured on 400,000 lines to an unread pipe: growth of 289,865,728 bytes with no
  bound and 69,681,152 bytes with a 4 MiB bound. The shutdown path now reads a monotonic clock, so a
  wall-clock step during shutdown no longer stretches or cuts the budget.
  **Apply to a derived backend:** a stalled stdout consumer now loses entries past
  `destinationQueue.maxBytes` instead of growing the process; set `destinationQueue: { maxBytes: 0 }`
  to restore the old behaviour. A custom destination that buffers on its own can implement
  `queuedBytes()` to be counted. `process.exit()` still does not wait for a queue (measured: 568 of
  200,000 lines delivered on a pipe); `await app.close()` before exiting delivers them.

## [1.4.16] - 2026-11-12

### Documentation

- The README is about a third shorter. Reference material that sat inside the Quick Start (HTTP logging, OpenTelemetry, resource identity, event names, error fields, context propagation) now has its own sections after Configuration, the Quick Start keeps install, register, async and inject, and release history and process notes are gone.
- The Performance section no longer quotes figures for bare Pino from Pino's own benchmark (its Node version did not match the specification's). It reports this repository's benchmark of the shipped configuration: about 274,000 entries/s, 0.345× of the bare wrapper.
- Removed the mention of a future `@bymax-one/nest-audit`, a package that does not exist.
- The README keeps the house section order: a compact Features list after Overview, and a Security Table and Tech Stack between Security Model and Testing & Quality.
- Two precision notes on the 1.4.15 entry below. Both concern a host on `redactStrategy: 'paths'` with `errorOwnFields: 'safe'`: there the redaction walk already converted a nested `Error` to data, so it was never written as `{}`, and it did not run the `Error`'s `toJSON`, so the output of that method, which is what the leak above describes, was not what reached the log. With the default `errorOwnFields: 'all'` the entry stands as written.
- `dist/` is unchanged.

## [1.4.15] - 2026-11-10

### Fixed

- **Under `redactStrategy: 'paths'`, an `Error` in the record is no longer written as `{}`.** A
  nested `Error`, or one held as metadata, lost its `type`, `message`, `stack` and `cause` and kept
  only its enumerable own fields, because those parts are not enumerable and the record reached
  Pino as an `Error` instance. It is now written the way the default `'names'` strategy writes it:
  `type`, `message`, `stack`, its own fields and its chain of `cause`s, with your `redactPaths`
  applied on top. The default names are censored in its own fields and its causes at any depth,
  past the four-level ceiling of `fast-redact`; data that is not an `Error` is still matched only
  by your configured paths, which is what the strategy is for. Found by measuring 1.4.13: a nested
  `Error` was `{}` even with no `redactPaths` at all.
  **This also closes a leak.** An `Error` that writes itself through `toJSON`, as an HTTP client's
  error does, was written with the output of that method, and a secret in it deeper than
  `fast-redact` reaches (an `authorization` header under `config.headers`) was
  written in clear under `redactStrategy: 'paths'`. Measured on 1.4.14 with
  `{ top: <Error whose toJSON returns { config: { a: { b: { c: { d: { headers: { authorization } } } } } } }> }`:
  the value appeared as written; it is now `[REDACTED]`.
  **Apply to a derived backend:** a host on `redactStrategy: 'paths'` now sees `type`, `message`,
  `stack` and `cause` where it saw `{}`, so a query or alert that matched the empty object matches
  the fields instead. Hosts on the default strategy are unaffected. A host on `'paths'` that logged
  an `Error` with a `toJSON` carrying credentials should treat what reached its log store as
  exposed and rotate them.

## [1.4.14] - 2026-11-09

### Added

- **A host can stop the tenant id from being whatever the client sent.** The bundled
  `RequestIdMiddleware` copies the `x-tenant-id` header into `tenantId` on every entry of the
  request, so any client could attribute its requests to another tenant. The default is unchanged.
  `http.tenantIdHeader` now also accepts `false`, which reads no header, and the new
  `http.tenantIdResolver: (request) => string | undefined` takes the tenant from what the host
  trusts. When a resolver is given it is the only source: the header is not read, whether the
  resolver answers or not. Its answer passes the same 256-character rule as the header, and a
  resolver that throws gives no `tenantId`.
  #### Apply to a derived backend
  A backend that authenticates its tenants sets `tenantIdHeader: false` or supplies
  `tenantIdResolver`; otherwise nothing changes.

### Fixed

- **A log call no longer throws for an `Error` that holds an accessor with no setter, under
  `redactStrategy: 'paths'`.** A non-enumerable getter-only property on an `Error` (a
  `defineProperty` with `get` and no `set`) met a path that censors it, and the assignment of the
  censor threw out of the log call. The copy of the `Error` the walk makes now discards the write.
  The secret was never written; the call used to fail.
  **Apply to a derived backend:** nothing to do.
- **A `tenantIdResolver` written as `async` no longer ends the process.** Its answer is a promise,
  which is no tenant id, and one that later rejected was an unhandled rejection. The answer is
  still ignored, and its rejection is now absorbed. Resolve the tenant synchronously, or set it
  later with `LogContextService.set('tenantId', ...)`.
  **Apply to a derived backend:** a resolver that is `async` gave no tenant id before and gives
  none now; read the tenant synchronously, or set it with `LogContextService.set`.
- **The 415 the body parser raises no longer repeats what the client sent.** `HttpExceptionFilter`
  answered an exposed client error with the parser's own message, and for an unsupported
  `Content-Encoding` or charset that message carries the header value inside quotes. The value
  reached the response and the `HTTP_EXCEPTION_HANDLED` entry. Both now say
  `unsupported content encoding` or `unsupported charset`. The status and every other message are
  unchanged.
  **Apply to a derived backend:** nothing to do.
- **The query string of a request no longer reaches a logged exception message.** The `url` fields
  of the access log, the interceptor and the filter always had the query stripped, but Nest words
  its not-found message as `Cannot GET /path?code=...&token=...`, with the whole URL, and
  `HttpExceptionFilter` wrote that message as the `msg` of `HTTP_EXCEPTION_HANDLED`. Any request to
  a route that does not exist, such as an OAuth callback or a reset link on a mistyped path,
  put its `code`, `state` or `token` in the log, where name-based redaction cannot censor free
  text. The request's own query string (`originalUrl` and `url`, as a mounted request differs) is
  now cut out of the message by exact substring, in the filter's `msg` and in the `errorMessage` of
  the interceptor and of the access log. The response is unchanged. A secret in the path itself
  (`;jsessionid=...`, a token segment, a percent-encoded `%3F`) is part of the path and stays.
  **Apply to a derived backend:** nothing to do.
- **The library's entry for a body the parser refused no longer quotes the body.** The parser
  words the message of a JSON syntax error with a piece of the body, or a partial value when one is
  left unquoted, and a `verify` function's message is the application's own text.
  `HttpExceptionFilter` wrote that message as the `msg` of `HTTP_EXCEPTION_HANDLED`, where
  name-based redaction cannot censor it. For `entity.parse.failed`, `entity.verify.failed` and the
  two unsupported 415 types the entry now carries a fixed message and the parser `type` as
  `bodyParserType`; the interceptor's `errorMessage` does the same. Any other exposed client error
  is logged with its own message, as before. Nest rebuilds the parser's `SyntaxError` (malformed
  JSON) as a `BadRequestException` before any filter runs, so on the Express adapter
  `BymaxLoggerModule` mounts a small error layer after the body parser that keeps the parser's
  `type` for the filter; another adapter, or a parser mounted after `app.init()`, keeps the old
  message. The response body is unchanged, and stays the application's concern.
  **Apply to a derived backend:** an alert or query that matched the old `msg` text of these
  entries matches `bodyParserType` now.
- **A log call no longer throws under `redactStrategy: 'paths'` on JSON-shaped metadata.** A
  `token` or `password` inside an object held under `cookie` or `authorization` made `@pinojs/redact` throw `TypeError: Cannot assign to read only property`, which the
  call surfaced to the application. That module assigns its censor into the object it is given, in
  strict mode, and the copies the name walk builds had non-writable properties. They are
  writable now, and so is the clone of an `Error`, which could also throw on 1.4.13 when a consumer
  path with a wildcard aimed at its `stack`, `message` or `cause` (`a.*.err.stack`) came together
  with a second path (a lone path did not throw). The secret is still censored, and the output of
  every other input is the same. The default `'names'` strategy was never affected.
  **Apply to a derived backend:** nothing to do.
- **No `toJSON` hook the walk did not see survives the redaction, in the default mode.**
  `JSON.stringify` reads `toJSON` after the redaction, with `[[Get]]`, so a hook the walk had not
  followed ran afterwards and could write a value under a censored name in clear. Shapes that did
  that: a function-valued Proxy whose `get` trap answers a hook that its `has` and descriptor traps
  hide, a `toJSON` accessor on an `Error` or on any object that answers no hook the first time and a
  hook afterwards, which the property loop or the clone of an `Error` copied along with every other
  property, and a function whose prototype is such a Proxy. A callable whose answer can change (a
  Proxy, a function with a `toJSON` accessor, or one with a Proxy on its prototype chain) is now
  dropped as a function with no hook is, a `toJSON` that reads as a function where the stringifier
  would honour it is not copied, and the clone of an `Error` ends with an own, non-enumerable
  `toJSON` set to `undefined`, which the stringifier reads before any hook on the prototype chain.
  The rule is about the output object, not about what the walk read earlier, which the original
  can change before the output is built.
  Ordinary input is unchanged, including a `toJSON` key that is not a function. These shapes need an
  object built by code that hides its hook, not a value read from data. The one visible change is
  that `Object.getOwnPropertyNames` of a logged `Error` clone lists `toJSON`; `Object.keys`, `for...in`
  and the JSON output are the same.
  **Apply to a derived backend:** nothing to do.

### Internal

- **`as const` tables are now mutated entry by entry in a development check.** Stryker neither
  removes a property or an element from a constant table nor changes a number in it, so an entry
  could disappear with every test green. `scripts/mutate-const-tables.mjs` does it, against a test
  command you give it, and `CLAUDE.md` has the command. It is a development tool and not a CI
  step. Its first run found 20 entries of the default redaction set that no test pinned, from
  `passwordHash` to `req.headers["x-auth-token"]`; a spec now pins every name and path that was
  shipped, and censors each name through the default redactor. Nothing in the package changes.
- **The `minimatch` denial-of-service advisory is closed in the dev tree.** The vulnerable range
  (>= 7.0.0 < 11.0.1) was reachable through the TypeScript ESLint parser, Stryker and Jest coverage. The
  10.x copies resolve to 11 and `test-exclude` moves to 8, which uses a `glob` that accepts it.
  Development dependencies only: the published package has no dependencies and its `dist/` does
  not change.

## [1.4.13] - 2026-11-08

### Fixed

- **A client error the body parser raises keeps its status.** An error with the `http-errors` shape,
  a `status` or `statusCode` from 400 to 499 and `expose: true`, such as a body over the limit
  (413) or an unsupported content encoding (415), was answered by `HttpExceptionFilter` as a 500
  `{ statusCode, message }`. That filter is registered by `forRoot` with `http.isEnabled` and
  `http.shouldCaptureExceptions` (default `true`), or by hand; `forRootAsync` does not register it, and an application that uses it without the filter was
  answered by Nest's own handler, with the right status, before and after. It is now answered
  with its own status and message, `{ statusCode: 413, message: 'request entity too large' }`, and
  logged as `HTTP_EXCEPTION_HANDLED` at warn level. The same error thrown inside a route is no
  longer logged as `HTTP_REQUEST_SERVER_ERROR` but as `HTTP_REQUEST_CLIENT_ERROR`. An error
  without `expose: true`, or with a status outside 400 to 499, stays a 500 with the fixed body.
  **Apply to a derived backend:** nothing to do; a client that read the 500 for these cases now
  reads the 413 or 415 the parser meant.
- **The README says which filter answers a parser error, and for whom.** `forRoot` with
  `http.isEnabled` and `http.shouldCaptureExceptions` (default `true`) registers the library's own
  exception filter as an `APP_FILTER` provider, so the
  import order of the modules decides between `APP_FILTER` providers, and `app.useGlobalFilters(...)`
  always answers ahead of them. `forRootAsync` registers no filter, so none of that applies to it
  unless the filter is registered by hand. The 1.4.12 note on this was written without that scope.
  Pinned by `use-request-context-filters.e2e-spec.ts`.

### Internal

- **A source file over 800 lines now fails CI unless it is on a frozen baseline.**
  `scripts/check-file-length.mjs` (`pnpm check:file-length`) runs in the `verify` job and, in a
  pull request, also compares the baseline with the base branch's, so the baseline cannot widen. It
  starts with the three files that are already over the limit. Nothing in the package changes.
- **The redaction walk is split into functions of at most 50 lines.** `walkObject` was 174 lines;
  it is now a short function that delegates to smaller ones, with the rationale kept as their
  documentation. No behaviour changes: 48000 comparisons of the old and the new walk over
  generated records (six configurations, as record root and not), and the existing suite, give
  identical output.

## [1.4.12] - 2026-11-08

### Added

- **`BymaxLoggerModule.useRequestContext(app)`.** Opens the request-id correlation scope ahead of
  the body parser, from `main.ts`, like `useNestLogger(app)`. A request the parser refuses
  (truncated JSON, an unsupported content encoding, a body over the limit) now has its `requestId`
  and the `x-request-id` response header, so a consumer's exception filter that reads the id from
  `LogContextService` writes the same value in its envelope. It mounts only the scope and can be
  combined with `applyAccessLog(app)` or `applyRequestIdMiddleware(consumer)`. Additive: nothing
  changes for an application that does not call it.

### Changed

- **1.4.11 behaviour its notes did not list.** Under `errorOwnFields: 'all'` with
  `redactStrategy: 'paths'`, an `Error` whose `toJSON` is a hostile accessor has been written as
  `UnknownError` since 1.4.11, as `redactStrategy: 'names'` already did; 1.4.10 wrote it as an
  `Error`. Nothing changes here; this records it.

#### Apply to a derived backend

Nothing is required: `BymaxLoggerModule.useRequestContext(app)` is a new static method and an
application that does not call it behaves as before. To have a request the body parser refuses
(truncated JSON, an unsupported content encoding, a body over the limit) carry its `requestId` and
the `x-request-id` response header, call it in `main.ts` right after `NestFactory.create()` and
before `app.init()` / `app.listen()`. Register the filter that writes the id into your envelope with `app.useGlobalFilters(...)` after
`NestFactory.create()`: with `http.isEnabled` (and `http.shouldCaptureExceptions`, which defaults to `true`) the library registers its own exception filter as an
`APP_FILTER` provider, and an `APP_FILTER` provider of yours was answered by it in the measurement,
with or without an injected dependency, while a filter registered with `useGlobalFilters` answered
instead.

## [1.4.11] - 2026-11-08

### Added

- **`errorOwnFields: 'all' | 'safe'` and `errorOwnFieldNames`.** Node's own errors carry values in
  their own fields: a failed child process has its `stdout`, `stderr` and `output`, an
  `AssertionError` its `actual` and `expected`, a file system error its `path`. A list of field
  names to drop cannot name them all, so `'safe'` writes only an allow-list of operational
  names (listed in the README) plus the names in `errorOwnFieldNames`, at
  every depth and for an `Error` nested in the metadata. The default stays `'all'` in the 1.x line,
  where every own field is written as before. Under `'safe'` the redaction also writes plain data: a
  function or a symbol is omitted, a Buffer or typed array anywhere in the record is its size
  marker, an `Error` is written from its own fields (its `toJSON` is not called), and a custom
  serializer receives it as a plain error-like object instead of an `Error` instance.

### Fixed

- **A Buffer in the metadata no longer makes the log call throw under `redactStrategy: 'paths'`.**
  Pino's path redaction cannot read a `Buffer`; the record is now walked first, so it never meets
  one.
- **An error from another realm is written as the error it is.** An `Error` made in a `vm` context,
  or by a Node core module under a test runner, is not an `instanceof Error`, so it was read as a
  plain object whose `name` and `message` were lost and came out as `UnknownError`. It is now
  recognised with `util.types.isNativeError` as well as `instanceof`.

### Changed

- **A binary value is written as its size.** A Buffer, a typed array or a `DataView` anywhere in the
  record, in an error's own fields, or as a member of an array there (how a child process's `output`
  arrives), was written as an object of its bytes. It is now `"[Binary 42 bytes]"`, in both modes
  and under both redaction strategies. Under `redactStrategy: 'paths'` the record is now walked once
  for this, so the walk's depth ceiling (100) and visit budget apply there. With every redaction
  turned off (`shouldDisableDefaultRedact`, no `redactPaths`, and `errorOwnFields` not `'safe'`)
  nothing walks the record and a Buffer outside `err` is written as Pino writes it.
- **A message is written at most 16384 characters long.** The `msg` of every call, the `message` of
  a serialized error and of each `cause` or `errors` link, the `message` of a nested `Error` in the
  metadata, the semconv `exception.message`, the `errorMessage` of a 4xx access-log entry, and the
  messages in the reports of a failed destination or of `pino-pretty` were written whole, so a
  message of 5 million characters made a line of 5 million characters. A message is now cut at 16384
  characters, after its line breaks and control characters are escaped, and ends with
  `…[truncated]`, as a stack does; the limit is one number for both. A cut never leaves half of a
  surrogate pair. The name of an error (the serialized `type`, the semconv `exception.type` and
  `error.type`, and the name in a failure report) is cut the same way. Metadata strings are the
  caller's data and are not cut.

#### Apply to a derived backend

Set `errorOwnFields: 'safe'`, and list in `errorOwnFieldNames` any own field you alert on that is
not in the default list (`orderId`, or `path` if a path is not data to you). Without it the error
entries keep every own field, as before, except that bytes are written as a size.

A Buffer you log on purpose is now written as `"[Binary N bytes]"` wherever it sits in the record;
convert it first (`buffer.toString('base64')`) to keep its content in the line.

A message longer than 16384 characters, such as the message of an
`assert` failure over two large objects, is cut and ends with `…[truncated]`; an ordinary message
is far shorter and is written as before.

## [1.4.10] - 2026-11-06

### Security

- **A database error is recognised from its SQLSTATE `code` alone.** 1.4.9 also required an own
  `severity` and an own `routine`. The PostgreSQL protocol sends the SQLSTATE `code` and the message
  on every error but `routine` only when the server includes it, and a client library or proxy may
  not expose `severity`, so a database error that arrived without them kept `detail`, `where` and
  `internalQuery`, which can quote the row. An error whose own `code` is a string of five characters
  from `0-9A-Z`, the first not `E`, now loses those three fields; its other fields stay. The first
  character rules out the operating-system codes of the same length (`EPIPE`, `EPERM`), and no class
  of the PostgreSQL error codes starts with `E`. An error with any other `code`, or none, is written
  as before.

### Changed

- **One redaction call stops expanding after 200000 containers.** The name redaction walks an object
  once per path that reaches it, so a value in which objects share references (a graph where each
  level holds the next twice) took time and produced output that doubled with each level: a graph 20
  levels deep took 570 ms and wrote 19 MB. A call now counts the containers it visits (an object, an
  array or an error, and also what an object's `toJSON` returns and an error's `cause` and `errors`,
  each of which is walked as a container of its own), and from the 200001st on it writes
  `'[REDACTION_BUDGET_EXCEEDED]'` in place of each container, keeping the primitives beside them, as
  `'[REDACTION_DEPTH_EXCEEDED]'` does for depth. Nothing is passed through unwalked. The added
  `type` and `message` of a nested `Error` also count against the cause-chain budget, as `cause` and
  `errors` do.
- **A stack is written at most 16384 characters long.** The engine builds the stack header from an
  error's `name` and `message`, and when those are themselves errors it stringifies them, so a
  single `stack` could reach hundreds of megabytes (about 54 MB in one measured line). The stack is
  now cut at 16384 characters, after the dependency frames are dropped and the control characters
  escaped, and ends with `…[truncated]`; a cut never leaves half of a surrogate pair. It applies to
  every stack the logger writes: the root `err`, each `cause` and `errors` link, a nested `Error` in
  the metadata, the semconv `exception.stacktrace`, the `stack` argument of `error(message, stack)`
  (cut, with its frames left as given) and the stack in a destination's shutdown-failure report on
  stderr.

#### Apply to a derived backend

Nothing to change in code. A stack longer than 16384 characters is cut and ends with `…[truncated]`;
an ordinary stack is far shorter. A single log call that makes more than 200000 container visits,
such as an array of 250000 objects in the metadata (an object with a `toJSON` counts twice, once for
itself and once for what it returns), now has its last containers replaced by the marker; a filter
or alert that reads the whole array should read the part that is kept, or the array should be
summarised before it is logged. Ordinary entries are unaffected.

## [1.4.9] - 2026-11-06

### Security

- **Error entries no longer carry what a failed driver call was given or quoted.** A driver puts the
  call that failed on its error (a Redis reply error carries `command: { name, args }`, a query
  error `parameters`) and a PostgreSQL error quotes the row in `detail` and the statement in `where`
  and `internalQuery`. The key-name redaction cannot see a value inside such a string, so it reached
  the entry. The `args` and `parameters` own fields of an error are now omitted, a `command` object
  is reduced to its `name`, and an error that PostgreSQL raised loses `detail`, `where` and
  `internalQuery` while its other fields stay. This holds for the root `err`, for every `cause` and
  `errors` link, for an `Error` nested in the metadata, and for a driver error held as a field of
  another error (a `driverError` or a `parent` field, for instance). `args` and `parameters` match
  in any case. A field of those names that you attach yourself to an error is no longer logged
  either; put it under a different name, or in the metadata, where name-based redaction applies.

  This covers the carriers above, not every driver: a field that carries a query's text or values
  under another name (a SQL string, `bindings`, an HTTP client's request body) is still written as
  the error holds it. Do not put such values on an error you log, or keep them out of its own fields
  before it reaches the logger.

### Changed

- **An `Error` nested in the metadata is logged with its content.** `{ inner: new Error('x') }` was
  written as `inner: {}`, because `JSON.stringify` skips an `Error`'s non-enumerable `message` and
  `stack`; the same held inside arrays and inside another `Error`'s own fields, and a nested `cause` or
  `AggregateError.errors` was lost with it. Outside a record-root key that has a serializer, such an
  `Error` is now written as what it was written as before (its own enumerable fields, censored by name,
  or the output of its `toJSON`) with `type`, `message`, `stack`, `cause` and `errors` added. A part is
  added only where the node has no key of that name, so nothing written before is replaced or removed,
  and a part that cannot be read is left out and the node carries `_errorFieldsIncomplete: true`. A
  `cause` or `errors` value that is not an `Error` is written as data and censored by name; it is never
  turned into text. The added chain and `errors` are bounded as the root `err`'s are, each ending in a
  `_truncated` marker; these limits apply to the added parts only.

#### Apply to a derived backend

Nothing to change in code. What can differ at run time:

- A nested `Error` that was written as `{}` is now written with its content, so a filter or alert that
  matched `inner: {}` stops matching, and a parser of nested errors gets new fields. Entries that hold
  one are larger, because the stack is included.
- A string `cause` is now logged exactly as a `message` is, and the root `err` already did so. Do not
  put secrets in an `Error`'s `message` or `cause`: the redaction works on field names and cannot see
  a secret inside a string.
- An own enumerable field of an `Error` named `type`, `message`, `stack`, `cause` or `errors` is kept
  as it was written, and the added part of that name is not written.
- The added `type` is censored when `type` or `name` is a covered name, and the added `stack` when
  `stack`, `name` or `message` is: both carry that text. Without such a covered name they are written.
- A custom serializer on a record-root key receives the same value it received before, censored as
  before and with any `Error` inside it still an instance. What a serializer returns is written as
  the serializer returned it, so an `Error` in its output is still `{}`: the added parts are for the
  metadata walk only. The one exception is the Security entry above: the arguments and quoted values
  of a failed driver call are omitted from an `Error` there too.
- This applies where the name redaction runs on the record, which is the default
  (`redactStrategy: 'names'` with at least one name covered). Under `'paths'`, or with no name covered,
  the record is not walked and a nested `Error` is written as before.

### Internal

- The server bundle budget (`scripts/check-size.mjs`) is raised to 32 KiB, re-derived from the built
  artifact with the usual headroom; the calibration history there has the measurements. The growth
  is executable code, not comment weight.
- The mutation inventory now exempts the two specs that judge no mutant, each with its reason
  (`scripts/mutation-inventory.exempt.json`): one spawns a script and imports nothing from `src/`, the
  other scans the text of the sources and the README.

### Tests

- The shapes of a nested `Error` are judged against the output recorded
  from 1.4.8: none may throw or fail the record where 1.4.8 did not, show a secret marker 1.4.8 did not,
  or drop a value 1.4.8 emitted.
- `LOGGER_ERROR_CODES`, `RESERVED_LOG_KEYS` and `RESERVED_LOG_KEYS_NOT_EMITTED` are compared whole
  against written-out lists, so an added, removed or renamed entry fails a spec.

## [1.4.8] - 2026-11-01

### Fixed

- **A logging call no longer throws because of what it was handed.** `error`, `warn`, `log`, `fatal`
  and the other NestJS variadic methods threw out of the call when an `Error` had a `name` or `message`
  getter that throws, and when the message had no text form (a null-prototype object, a throwing
  `toString`). In `catch (e) { logger.error(e) }` that second throw replaced the original error and
  nothing was logged. The call now returns and the entry is written: an unreadable `Error` arrives as
  the same `err` node `errorStructured` produces, with `err.type: 'SanitizeFailed'`, and a message with
  no text form is logged as `Unreadable log message`.

#### Apply to a derived backend

Nothing to change in code. What can differ at run time:

- Entries that were never written now appear. A host that handled the throw (a `try` around the logging
  call, or an error handler that reacted to it) no longer sees it; one that relied on the throw to detect
  a hostile input should look for `err.type: 'SanitizeFailed'` (an `Error`) or the message
  `Unreadable log message` (a message) instead.

### Tests

- Each variadic position with an unreadable `name` or `message`, and each message with no text form on
  `error`, `warn` and `log`, has a failing-first spec through the real Pino pipeline, with a control that
  a readable error is logged as before.

## [1.4.7] - 2026-11-01

### Fixed

- **`errorStructured` keeps its `logKey` when the `Error` cannot be read.** A hostile `Error` (a Proxy whose
  `ownKeys` throws, an own getter that throws, a `stack` or `message` getter that throws) made the whole
  record fail the name redaction, so the entry arrived as `LOGGER_REDACTION_FAILED` and lost the caller's
  `logKey`, `userId` and metadata. The `Error` node is now isolated: when it cannot be walked it is replaced
  by its sanitized form and walked again, so the name redaction still applies to whatever can be read. An
  unreadable `stack` or `cause` no longer degrades the node to `SanitizeFailed`; it keeps `name` and
  `message` and carries `_errorFieldsIncomplete: true`. A hostile value that is not an `Error` still fails
  the whole record, as before.
- **A stale comment in `HttpExceptionFilter` is corrected.** It said the cause chain was dropped at
  `errorStructured`; the entry keeps the cause chain and `AggregateError.errors`, and the response body
  that rides along as an own field is name-redacted. A new spec pins both.

#### Apply to a derived backend

Nothing to change in code. What can differ at run time:

- An alert on `LOGGER_REDACTION_FAILED` that fired for an unreadable `Error` stops firing for it. The event
  now arrives under its own `logKey`, with the `err` node carrying `_errorFieldsIncomplete: true`. To find
  these entries going forward, filter on `err._errorFieldsIncomplete: true` or `err.type: 'SanitizeFailed'`. `LOGGER_REDACTION_FAILED` is
  left for a record that really cannot be read, such as hostile metadata.
- An error whose `stack` or `cause` getter throws used to reach the log as `{ type: 'SanitizeFailed' }`; it
  now keeps its `type` and `message` and carries the marker. Code that matched `SanitizeFailed` for that
  case should match the marker instead.

### Tests

- An `Error` that cannot be read has a failing-first spec at the redactor and through the real Pino
  pipeline, including a readable `password` next to a throwing getter and a hostile `message` getter, with
  no clear secret in the line. Two existing cases that pinned the old degradation (`SanitizeFailed` for a
  throwing `stack` getter, the record-level envelope for a hostile `Error`) now pin the new behavior.

## [1.4.6] - 2026-11-01

### Fixed

Five places swallowed a failed side effect with no trace. Each now leaves one.

- **A destination failure whose cause cannot be read is no longer dropped.** When a sink's `onInit`,
  `onRegistryReady` or `write` failed with a value that has no text form (a null-prototype object, a
  throwing `toString`, an `Error` with throwing `name` or `message` getters), the `stderr` line was not
  written at all and the sink stopped receiving entries unannounced. The line is now written with
  `err: { type: 'UnknownError', message: 'unreadable value' }`.
- **`PinoUnexpectedErrorSink` announces a report it had to drop.** When logging the report threw, or
  the report could not be read, the `HTTP_UNEXPECTED_ERROR` entry, the only record of an unhandled
  exception, vanished silently. One `HTTP_UNEXPECTED_ERROR_DROPPED` line now goes to `stderr`, outside
  the sink set that may be what failed. The response is unaffected.
- **`PrettyDevDestination` reports the real failure.** Every failure of `import('pino-pretty')` or of
  `build()` was rethrown as "pino-pretty is not installed" with the original error discarded. Only a
  failure to resolve `pino-pretty` itself keeps that message; anything else throws
  `[PrettyDevDestination] pino-pretty failed to start: <message>`, and the original error is the
  `cause` in both cases.
- **An error node says when its own fields are missing.** When an error's own properties could not be
  read (a Proxy whose `ownKeys` throws, a getter that throws), none was copied and nothing said so. The
  node now carries `_errorFieldsIncomplete: true`.
- **A broken `@opentelemetry/api` install is reported once.** Every failure to load it was folded into
  "not installed", so correlation could be off with no sign. A missing module stays silent, as
  designed; one that is installed but throws while loading, or exports no usable `trace` namespace, writes one
  `LOGGER_OTEL_API_BROKEN` line to `stderr`.

#### Apply to a derived backend

Nothing to change in code. What can differ at run time:

- `stderr` can carry two lines it never carried: `HTTP_UNEXPECTED_ERROR_DROPPED` and
  `LOGGER_OTEL_API_BROKEN`, both NDJSON like the destination-failure lines. Add them to whatever
  alerts on the library's `stderr` codes. `RESERVED_LOG_KEYS` gains these two keys, so an application
  event must not reuse them.
- A host that already logs an event under `HTTP_UNEXPECTED_ERROR_DROPPED` or `LOGGER_OTEL_API_BROKEN`
  sees no change in that entry: nothing is renamed, rejected or dropped, and its `event.name` is
  derived from the key as for any other (`http.unexpected.error.dropped`, `logger.otel.api.broken`).
  What changes is that, where stdout and stderr reach the same place, an alert or filter on either
  key now matches the library's `stderr` line and the host's own entries alike. Rename the host event.
- `LOGGER_DESTINATION_INIT_FAILED`, `LOGGER_DESTINATION_WRITE_FAILED` and the hook-failure line now
  appear for failures that were silent before. A deployment that saw none was either healthy or
  losing entries without knowing.
- Code that matches the text "pino-pretty is not installed" on a `PrettyDevDestination` init error now
  matches only a genuine resolution failure; match `failed to start` for the rest, or read `cause`.
- Log processing that reads error nodes can meet `_errorFieldsIncomplete: true`, on an error whose own
  fields could not be read.

### Tests

- A failure whose cause cannot be read, a dropped unexpected-error report, a `pino-pretty` failure of
  each kind, an error whose own fields cannot be enumerated and a broken `@opentelemetry/api` each have
  a failing-first spec. The fixtures that simulated a missing `pino-pretty` or `@opentelemetry/api` now
  carry the resolution code Node attaches to the real error, because the code is what tells an absent
  module from a broken one.

## [1.4.5] - 2026-11-01

### Documentation

- The README's testing section and command list now state the mutation gate as 100, to match
  `stryker.config.json`. The live contributor docs that named 95, or called 97.42 % the
  theoretical maximum, say 100 and describe the in-source suppressions.

### Tooling

- Stryker's `thresholds.break` is 100, so `pnpm mutation` and the cold run fail below a score of 100. `high` and `low` are 100 too.

## [1.4.4] - 2026-11-01

### Documentation

- The Quick Start's "Output (JSON, production)" sample is now exactly what the flow prints:
  it gains `deployment`, `userId` and `event.name`, and its version matches the snippet. The
  request and trace fields (`requestId`, `tenantId`, `traceId`, `spanId`) are no longer in it, since
  they are absent outside an HTTP request and an active span; a sentence says when they appear.

### Tests

- A unit test executes the README Quick Start (sections 2 and 4) as written and asserts the JSON
  lines it logs. `check:published` only type-checks the snippets; this one runs them. It also
  requires the README's "Output (JSON, production)" sample to have the same keys as the real line.

## [1.4.3] - 2026-10-31

### Added

- `LOGGER_REDACTOR_TOKEN`, `REDACT_COMMON_FIELDS` and `isValidTraceId` are exported from the package
  root. The token is the injection point of `PinoLoggerService`'s redactor, so a consumer composing
  its own providers can now name it. `REDACT_COMMON_FIELDS` is the name list the
  default redactor matches, and `DEFAULT_REDACT_PATHS` is built from it, so extending the defaults no
  longer means copying the names. `isValidTraceId` is the check the trace mixin already applies.
  `sanitizeError` stays internal: its output shape is not a contract this release commits to.

### Deprecated

- `@LogContext(name)` is marked `@deprecated`. It records a label as class metadata and nothing in
  the package reads it, so the label has never been applied. `@InjectLogger(MyClass.name)` is the
  working equivalent. `shouldUseAsNestLogger` was already deprecated and is unchanged.

### Fixed

- **A custom `timestamp` can no longer break the log line or add fields to it.** Pino inserts the
  value into the JSON line verbatim, and the library wrapped it in quotes without encoding it, so a
  quote, a backslash or a newline in the returned string produced invalid JSON for every entry, and a
  crafted value such as `","injected":"x` added a field. The value is now encoded as a JSON string,
  and `time` carries exactly what the function returned.

### Breaking

- **`http.excludePaths` now excludes `/health/live` and `/health/ready` by default**, the probes of
  `@bymax-one/nest-core`, so the defaults are `/health`, `/health/live`, `/health/ready` and
  `/metrics`. A probe hit every few seconds drowned the record (8272 of 8274 entries on one
  deployment). Each default is an exact, anchored path, so a route such as `/health/other` is still
  logged.
- **Options are validated more strictly at bootstrap**, each rejection naming the option and, where
  there is a value to show, what was received. Added checks: `maxEntrySizeBytes` must be a finite number (a `NaN` or `Infinity`
  made the size gate never trip); `isGlobal`, `shouldDisableDefaultRedact` and the `http` and `otel`
  switches must be booleans (the string `'false'` is truthy); `redactCensor` a string; `timestamp` a
  function; `redactPaths` an array of non-empty strings; `serializers` an object of functions;
  `destinations` an array whose entries have a `write` method, a non-empty `name` and function hooks;
  `http` and `otel` objects; `http.excludePaths` an array of `RegExp` (a pattern from another realm,
  such as a `vm` context, is accepted); `http.tenantIdHeader` and the
  three `otel.*Field` names non-empty strings; `otel.fieldFormat` `'camelCase'` or `'snake_case'`
  (an unknown value silently behaved as `camelCase`).
- **`PrettyDevDestination` refuses to initialize when `NODE_ENV` is `production`.** The 0.1.0 entry
  said it was auto-disabled in production, and nothing did that: registered there it rendered ANSI
  colour through a main-thread transform into the log stream. It now fails at `onInit()` with a
  message naming the cause; the registry reports `LOGGER_DESTINATION_INIT_FAILED` on stderr, later
  writes to it are dropped, and when it is the only destination entries go to stdout as raw NDJSON.
  Only the exact value `production` refuses.

#### Apply to a consumer

- A deployment whose own `/health/live` or `/health/ready` route should stay in the log now sets
  `http.excludePaths` itself. A value replaces the defaults, and `[/^\/health$/, /^\/metrics$/]`
  restores the previous list.
- An application that passed a value of the wrong kind, such as `http: { isEnabled: 'false' }` or a
  destination without a `name`, now fails at bootstrap with a message naming the option, where it
  previously booted with that value ignored or misread. Correct the value.
- A deployment that registers `PrettyDevDestination` with `NODE_ENV=production` now gets raw JSON on
  stdout and one stderr line instead of coloured output. Register it only outside production, for
  example `...(process.env.NODE_ENV === 'production' ? [] : [new PrettyDevDestination()])`, and keep
  `DefaultStdoutDestination` in the list.

### Documentation

- The error catalog listed codes that nothing in the library emits (for example
  `LOGGER_INVALID_OPTIONS` and `LOGGER_OTEL_API_UNAVAILABLE`), and described them as thrown. A thrown
  error carries a message, not a code, so the catalog now separates the message each thrown error
  starts with from the log keys the library writes. It also gains the errors it omitted and the real
  surface of a missing `@opentelemetry/api`, a `LOGGER_BOOTSTRAP_WARNING` with
  `reason: 'OTEL_API_UNAVAILABLE'`.
  `readme-error-catalog.spec.ts` scans every throw site in `src` and fails when a row and the code
  disagree in either direction.
- The README documents the injection tokens and the exported helpers, the `useClass` and
  `useExisting` forms of `forRootAsync`, the rules the request-id middleware applies to an inbound
  `x-request-id` and tenant header (a value that fails them is replaced, not cleaned), and that a
  Fastify adapter is not supported.
- `forRootAsync` does not register the exception filter, which `forRoot` does, and the README now
  says so under the async example, in the options table and in the `http` option JSDoc. Measured with
  the same failing controller on both paths: with `http.isEnabled`, `forRootAsync` emits the access
  log (`HTTP_REQUEST_START`, `_CLIENT_ERROR`, `_SERVER_ERROR`) and the real error reaches its terminal
  entry, but not `HTTP_EXCEPTION_HANDLED` or `HTTP_EXCEPTION_UNHANDLED`; the 500 response is
  identical. Registering `{ provide: APP_FILTER, useClass: HttpExceptionFilter }` yields them. The
  difference is deliberate, and a spec pins the behaviour and the remedy.
- `ILogDestination` JSDoc: `write` no longer says a failing destination "may be temporarily
  skipped". Nothing skips a destination that initialized: every failed entry is dropped for it and
  reported, and it keeps receiving entries. Only one whose `onInit()` failed receives none.
  `minLevel` says it can only narrow what the module `level` lets through.
- The README prose and tables are corrected against the code; that correction touches no source file.
  - The options table gave `level` a default of `'info'`. Outside `NODE_ENV=production` the default
    is `'debug'`. It now lists the options it omitted: `isGlobal`, `serializers`, `timestamp`, the
    deprecated `shouldUseAsNestLogger`, and `otel.traceIdField`, `otel.spanIdField` and
    `otel.traceFlagsField`.
  - `DefaultStdoutDestination` was called "always active". It is the default sink only while
    `destinations` is empty, as the Destinations section already said. A destination whose
    `onInit()` rejects was described as staying in the write fan-out. It is removed from the fan-out
    and from shutdown.
  - The architecture diagram showed `info(logKey, msg, context, metadata)`; the third parameter is
    `userId`. It named a `composedMixin()` that does not exist (the function is
    `createTraceContextMixin`) and put `userId` in the scope `RequestIdMiddleware` opens, which holds
    `requestId` and `tenantId`.
  - The tech stack badges now read pnpm 11 and tsup 9. The URL normalization lists name ULID and
    nanoid segments as well as UUID and numeric ones. The `LogContextService` table lists `get()`.
    The last two HTTP log keys sit inside their table.
  - The Pino throughput figures are attributed to Pino's own benchmarks, the `Scope.REQUEST` cost
    to NestJS's estimate, and the EPIPE guard note names its one exception, `pino-pretty`'s own
    stream.
  - The resource identity example passed `process.env.POD_UID` to `service.instanceId`, which does
    not compile under `exactOptionalPropertyTypes` because the value can be `undefined`. It now reads
    `process.env.POD_UID!`.

### Tests

- `readme-options.spec.ts` parses the three option tables in the README and checks every default
  against the defaults the module applies, and checks that the tables list exactly the options the
  module resolves, so a default that drifts, or an option added without a row, fails the suite.

## [1.4.2] - 2026-10-30

No breaking changes. Dependency and build-tooling maintenance only. No source file under `src/` changes and the
runtime JavaScript in `dist/` is byte-identical to `1.4.1`.

### Security

- Raise the pnpm override floors for transitive devDependencies that resolved to versions
  with new advisories: `body-parser` `^2.4.0` (GHSA-27r3-jxmh-p828, DoS on trailing bytes after a
  compressed body), `multer` `^2.5.0` (GHSA-q7qp-rjg7-q26m, DoS from a pending async
  `fileFilter`), `qs` `^6.16.1` (GHSA-6pq8-jhm2-2vcw, `qs.stringify` DoS) and `zod` `^4.6.6`
  (GHSA-mrhx-c7xc-m3w5, memory exhaustion on oversized collections). Dev-only: the published
  package has zero runtime dependencies.
- Ignore GHSA-gcqx-w48m-w2h4 (`deepmerge` <= 4.3.1, prototype poisoning in `mergeObject`) in
  `osv-scanner.toml` until 2027-01-27. No patched release exists, and `deepmerge` is reached
  only through `jest-config`, a devDependency. Remove the entry when a fixed `deepmerge` ships
  or jest drops it.

### Changed

- Build with `tsup` 9 (devDependency, was 8.5). The published `.mjs` and `.cjs` bundles are
  byte-identical; the `.d.ts` and `.d.cts` files re-emit type exports as a separate
  `export type { … }` statement instead of inline `type` modifiers, which declares the same
  public surface. `attw` reports no problems and the bundle-size budgets hold.
- Resolve `@opentelemetry/api` to 1.10.0 in the lockfile (was 1.9.1), so the test suite runs
  against the current API release. The `^1.9.0` range in `package.json`, devDependency and peer
  alike, is unchanged.
- Bump `github/codeql-action/upload-sarif` to 4.39.1 in the Scorecard workflow. CI only; nothing
  ships.

### Documentation

- The runtime bundles are unchanged, and the type declarations were regenerated by `tsup` 9.
- The 1.0.1 and 1.0.8 release notes are corrected: 1.0.8 now records the id-safe charset
  validation of inbound `x-request-id` and tenant ids that it already shipped.

#### Apply to a consumer

No action required. There is no new public API, no peer range changed, and the runtime JavaScript
is byte-identical to `1.4.1`; only the grouping of type exports in the declaration files differs.

## [1.4.1] - 2026-10-23

No breaking changes.

### Added

- **`PinoUnexpectedErrorSink` — the cause of a nest-core `500`, logged.** When nest-core's exception
  filter turns an unexpected error into `500 BYMAX_INTERNAL_ERROR`, the access-log line carries the
  cause only when this package's HTTP interceptor saw the error. An error raised before it (in a
  guard or a middleware), or any error with HTTP logging off, left a synthetic
  `Error("GET /url → 500")` or no line at all. nest-core 1.6.2 adds an
  optional `BYMAX_UNEXPECTED_ERROR_SINK` token. This class implements it: one `error` entry per
  unexpected error, keyed `HTTP_UNEXPECTED_ERROR`, with the original error's type, message, stack
  and cause chain, plus `method`, the route template (`route`, never the raw URL) and
  `correlationId`. It adds nothing else from the request — no body, headers or query string — and
  `record()` never throws. The error keeps its own enumerable fields, as on every `err` entry, so
  request data an error object carries itself is logged under the usual key-name redaction.

  This package still does not depend on nest-core. The class matches nest-core's contract by
  shape, and the types it implements are exported as `IUnexpectedErrorSink` and
  `UnexpectedErrorReport`.

  `HTTP_UNEXPECTED_ERROR` joins `RESERVED_LOG_KEYS`. An application that already writes that key
  for its own events should rename them, or its queries will mix the two.

#### Apply to a derived backend

Requires `@bymax-one/nest-core` 1.6.2 or later. Nothing changes until you bind the sink: the token
is optional and unbound by default. Bind it from a `@Global()` module imported next to
`BymaxLoggerModule`:

```typescript
@Global()
@Module({
  providers: [{ provide: BYMAX_UNEXPECTED_ERROR_SINK, useClass: PinoUnexpectedErrorSink }],
  exports: [BYMAX_UNEXPECTED_ERROR_SINK]
})
export class UnexpectedErrorSinkModule {}
```

`BYMAX_UNEXPECTED_ERROR_SINK` comes from `@bymax-one/nest-core` and `PinoUnexpectedErrorSink` from
`@bymax-one/nest-logger`. To verify, make a route throw a plain `Error`: the response stays
`500 BYMAX_INTERNAL_ERROR`, and the log gains one `HTTP_UNEXPECTED_ERROR` line next to the
access-log line.

## [1.4.0] - 2026-08-30

No breaking changes. Nothing you have wired stops working, and no export was renamed.

### Added

- **`applyAccessLog(app)` — the access log mounted ahead of the body parser.** A request the body
  parser rejects never reaches module middleware, so until now it never reached the access log
  either. NestJS registers the parser one line before it registers module middleware
  (`@nestjs/core/nest-application.js`: `registerParserMiddleware()` then `registerModules()`), and
  Express dispatches in registration order, so `next(err)` from the parser skips every remaining
  non-error handler — module middleware, guards, interceptors and the route handler alike. A `POST`
  carrying truncated JSON produced no access log at all, and the same hole covers a payload over the
  body limit and an unsupported content type: the requests a client got wrong or an attacker shaped.

  What you got before this release depended on your wiring, and neither answer was good. With
  `forRoot` and the default `shouldCaptureExceptions`, the filter **did** catch the parser rejection
  and emit one `HTTP_EXCEPTION_HANDLED` line — measured, not assumed — but with **no `requestId`**,
  because the correlation scope is mounted behind the parser too and never opened. The client could
  send `x-request-id` and the entry carried nothing to join it to. With `forRootAsync`, or with
  `shouldCaptureExceptions: false`, there was nothing at all. A 400 you cannot trace to the caller
  is the same defect as a missing 400, wearing a healthier face.

  `INestApplication.use()` delegates straight to the HTTP adapter and `init()` — where the parser is
  registered — does not run until `listen()`, so mounting from `main.ts` lands ahead of the parser,
  the same reason `helmet` and `cookie-parser` are mounted that way. `HttpAccessLogMiddleware`
  needed no new logic to work there: it already emits from the response's `'close'` event, reading
  `statusCode` and `writableFinished`, so it never depended on a route matching, a handler running
  or a filter catching anything. It was written correctly and mounted too late.

  One line in and one line out now cover the parser rejection, the unmatched-route 404, the guard
  rejection and the aborted connection alike. Call it after `NestFactory.create()` and **before the
  application initializes** — that is, before `app.init()`. `listen()` only triggers `init()` when it
  has not already run, so "before `listen()`" is the same deadline for the usual bootstrap and the
  WRONG one for a serverless entry point or an integration test that does `await app.init()` and
  wires up afterwards: that mount lands behind the parser and logs nothing extra, with no error to
  say so.

- **`HttpAccessLogMiddleware` is exported.** Without the class, an early mount was impossible to
  express — a consumer with its own bootstrap sequence had no way to reach it. It is the same class
  `applyRequestIdMiddleware` has always wired; only its visibility changed.

- **`LogContextService.runMerged(context, callback)`** — a scope that EXTENDS the enclosing one
  instead of replacing it, for the case where an inner scope is genuinely a refinement of the outer:
  adding a `userId` once authentication resolved it, without restating the `requestId` the
  middleware already set. Outside any scope it behaves exactly like `run()`. Writes inside it never
  reach the enclosing context — the merge produces a fresh object.

### Fixed

- **Two mounts of `RequestIdMiddleware` minted two different correlation ids.** `use()` sets the id
  on the RESPONSE header and never writes it back onto `req.headers`, so a second mount with no
  inbound header saw nothing and minted its own: the outer set the response header to one UUID and
  the inner overwrote the log context with another, leaving the header and the entries disagreeing
  about which id the request had. Each answer was internally consistent, which is why it survived —
  nothing looked broken from either side alone.

  The middleware is now idempotent, off two marks kept on the REQUEST rather than off a header
  write-back. Writing the minted id back onto `req.headers` would have worked and was rejected
  deliberately: it conflates "the client sent this id" with "we minted this id", and anything
  downstream treating an inbound header as client-attested would start reading our own UUID as the
  caller's.

  **What is adopted is the id this library validated for this request — not whatever the log context
  happens to hold**, and the difference decides how a gateway-provided id has to be passed. An id
  that reaches the middleware only through an enclosing `LogContextService` scope is never adopted
  and never echoed. With generation on, the request gets its own id: the inbound `x-request-id`, else
  a fresh UUID. With `shouldGenerateRequestId: false` and no inbound header, an enclosing `requestId`
  is inherited into the request's entries but no response header is set. **To have an upstream id
  echoed, send it as `x-request-id`.**

  The marks are two because they answer two questions and either can be true alone. One records that
  a scope for this request was opened, and decides whether a second mount opens another. The other
  records the validated id, and decides what may be echoed — read from the request rather than the
  store, so a value middleware replaced between the mounts (`set()` takes `unknown`) cannot reach the
  response header. The adopt path also **restores** the validated id to the active context, because
  the emitted entry reads `requestId` from the store: echoing one value while leaving another in the
  store would produce the same header/entry split this change exists to remove.

  The request's own scope now starts from the enclosing scope's fields rather than from nothing,
  which fixes a second thing in the same place: a consumer that opened its own scope upstream — a
  tenant resolved at the edge — had it **discarded** for the whole request, because `run()` replaces
  the context.

  What it inherits is an ALLOWLIST — `requestId` and `tenantId`, the library's own correlation
  fields — and that shape took three review rounds to reach. A denylist cannot be made safe here:
  `LogContext` explicitly permits arbitrary consumer keys, so an application-defined `accountId` or
  `sessionId` misattributes a request exactly the way `userId` does, and no list of forbidden names
  is ever complete. Measured on the denylist version: a request opened inside a scope holding
  `{ accountId, sessionId }` inherited both.

  The identity cases the denylist did catch are worth recording, because they are what the allowlist
  now covers by construction. `userId` is resolved by a guard that runs after this middleware, and
  the mixin copies the store onto every entry while `PinoLoggerService` deliberately does not write
  `userId: undefined` when the argument is omitted — so an anonymous request inside a scope holding
  `userId: 'admin-u1'` was logged under `admin-u1`. Trace fields leak the same way, in every naming:
  the mixin overwrites them from the active span but only when there IS one, and the field names are
  configurable (`otel.fieldFormat: 'snake_case'` renames all three), so a literal exclusion was
  wrong in both directions at once.

  Dropping a field a consumer set upstream is not a regression — before this release `run()`
  discarded all of it — and it fails in the safe direction: a missing field is visibly missing,
  where an inherited identity is wrong while looking right.

- **A `g` or `y` flag on an `excludePaths` pattern excluded the path only every other time.**
  `RegExp.prototype.test` on such a pattern advances its `lastIndex` and resumes from it, so the
  same pattern tested twice against the same path returns `true`, then `false`. Measured on
  `/^\/health$/g` against `/health`: `true, false, true, false`. The patterns live in module
  options — one frozen array shared by the access-log middleware and the HTTP interceptor for the
  lifetime of the process — so a consumer who carried a `g` flag in from a copied pattern saw
  excluded health checks reappear at half rate, with no error and nothing to suggest the config was
  not working.

  This predates `1.4.0`; mounting both wiring helpers only made it sharper, because the two mounts
  then test the same pattern twice within a single request and disagree outright. Both call sites now
  go through one matcher that clears the stored position before testing, so the answer depends only
  on the pattern and the path. Flags that say WHAT matches (`i`, `m`, `s`, `u`) are the consumer's
  expressed intent and are untouched. Raised by Codex.

  The clear happens only for a pattern that actually carries a position, and that guard is
  load-bearing: `Object.freeze` on a `RegExp` — which a deep-freeze over a config module reaches —
  makes `lastIndex` non-writable, and under ESM's strict mode assigning to it throws
  `TypeError: Cannot assign to read only property 'lastIndex'` while `.test()` on the same pattern
  works. Clearing unconditionally would have turned a working configuration into a throw on the
  request path. A frozen pattern that IS global stays broken, and not by this: `test()` writes
  `lastIndex` itself, so it throws before any of this runs.

- **A second mount of `HttpAccessLogMiddleware` doubled every access-log line.** It claims the
  request's log lifecycle so the interceptor stays silent, but never checked whether the claim was
  already made. It now stands down on an already-claimed request: one START and one terminal entry
  per request no matter how many times it is mounted. The claim is per-request state, so a
  different request is unaffected.

### Documentation

- **`run()` now says that a nested scope DISCARDS the enclosing one.** The docblock said "a fresh
  context scope", which does not tell a reader that an outer scope's fields are gone for the whole
  inner one — nothing throws, `get()` just returns `undefined`, and the field is missing from every
  entry the callback emits. Reported by a consumer that lost a `tenantId` resolved at the edge.

  Replacement remains the default, and the reason is the direction the other choice leaks: a
  background job started inside a request scope would silently inherit the caller's `userId` and
  attribute its entries to a user who never triggered it. A missing field is visibly missing; an
  inherited one is wrong while looking right. `runMerged()` is the explicit opt-in.

- **The README states what is not logged, and what a rejected request actually produces today.** The
  absence read as a misconfiguration to whoever went looking for it, and cost a consumer real time
  before it was traced to the parser. The new §5 subsection carries the ordering, the two-row table
  of what each wiring emits, and the `main.ts` snippet.

- **`applyAccessLog` names `init()` as its deadline, not `listen()`.** `listen()` only triggers
  `init()` when it has not run yet, so "before `listen()`" is true for the usual bootstrap and
  false for a serverless entry point or an integration test that does `await app.init()` and wires
  up afterwards — that mount lands behind the parser and logs nothing extra, with no error to say
  so. A late mount is not rejected at runtime because NestJS exposes no supported signal for it
  (`isInitialized` is private, and inspecting the adapter's router would break on a patch release
  while claiming to be a safety net), so the deadline is documented at the call site instead. Raised
  by Codex.

## [1.3.1] - 2026-08-18

### Documentation

- **`excludePaths` says what its defaults do not reach.** The defaults are
  `[/^\/health$/, /^\/metrics$/]`, and `@bymax-one/nest-core` serves liveness and readiness at
  `/health/live` and `/health/ready` with no bare `/health` at all — so the default excludes a
  route that does not exist while logging both probes. A consumer running both measured **8272 of
  8274** HTTP entries as the liveness probe, at one container healthcheck every ten seconds; at
  orchestrator volume it is the same shape with more zeros. There is no error and no warning, and
  the config reads as though it were handled.

  The defaults are **not** widened, and the reason is checkable rather than a preference: both
  prefixes are configurable there (`DEFAULT_HEALTH_PATH`, `DEFAULT_METRICS_PATH`). A default
  naming specific subpaths would be less wrong rather than correct, and a prefix pattern would
  silently swallow a consumer's own `/health/*` route they did want logged. Excluding a path
  decides which requests vanish from the record, so it stays explicit — the docblock now carries
  the one-line fix for the stock layout, and it ships in the `.d.ts` where someone wiring the two
  libraries reads it.

### Internal

- **The last surviving mutant is gone, by deletion rather than annotation.** A `catch` in
  `report-destination-failure` re-assigned `undefined` to a variable already `undefined` from its
  declaration, so emptying the block changed no output for any input and no test could kill it. A
  Stryker directive was tried first and was not honoured at that position. The project scores
  **100.00** on a cold run: 1515 mutants, 841 killed, zero survivors, 145 documented equivalents.

## [1.3.0] - 2026-08-18

### Fixed

- **A frozen `Error` lost every field, including its own message.** A consumer that freezes its
  errors — deliberate and documented practice, so nobody mutates an issue list after the throw —
  hands over properties that are neither writable nor configurable. The redactor's clone inherited
  those descriptors, and rewriting any key whose walked value is a fresh object (a censored secret,
  or simply the structural copy the walk makes of a nested array) could not redefine it. That
  failure reached the fail-closed guard and dropped the **whole** record, so the entry became
  `_redactionFailed: true` and nothing else — total silent loss on the error that crashed the
  process, which is the one entry worth logging.

  A frozen error carrying only scalars never showed it, because redefining a property with the same
  primitive succeeds; it took a nested object to expose it. Reported against 1.2.7 by a consumer and
  reproduced unchanged on 1.2.9.

  The clone is transient — built, serialized, discarded — so it is now built with relaxed
  descriptors and the write always lands. **The caller's error is never touched**, and freezing
  remains the caller's guarantee about the caller's own object.

  A non-configurable secret is now **censored** rather than dropped: same protection, without
  losing the surrounding fields. The frozen error also keeps its **stack** again — V8 exposes it as
  an own property bound to the original's internal state, so the clone pins a resolved copy, and on
  a frozen error that pin was failing silently too. The case that did NOT drop the record was
  therefore already reaching the sink with its trace erased, which is the same defect wearing a
  healthy face; a consumer measured that independently. `LOGGER_REDACTION_FAILED` is unchanged for the case it was written
  for — a record the walk cannot READ, such as a throwing getter or a hostile proxy.

### Documentation

- **The limit of field-based redaction now ships.** A value interpolated into the message has no
  field name for any strategy to match — not an uncovered one, none — so no configuration closes
  that gap and the rule is "a value that matters is a field, not text". It was stated only in
  `docs/OBSERVABILITY-CONTRACT.md`, which is not in `files`: it reached whoever had the repository
  and nobody who installs from npm. The decision it governs is made at a call site in a derived
  backend whose only copy of this contract is what the registry delivers, so it is in the README's
  security model now, beside the case it sharpens — that one covers a secret inside a field's
  **value**, this one a value with no field at all.

- **The `minLevel` entry below, under 1.2.9, now names the direction of its change.** The behaviour
  changed in that release and its record stays there; what shipped here is the paragraph explaining
  what upgrading does. A sink configured with an unrecognised level was silent and starts delivering
  at the module level, which arrives as a step change in ingestion cost and reads as a noise
  regression unless the note says which way it moves. Two consumers asked for this independently.

## [1.2.9] - 2026-08-16

> **`1.2.8` was merged but never published.** The defect below was found in it after the merge and
> before any tag existed, so the version was left untagged rather than released and superseded. npm
> therefore goes `1.2.7` → `1.2.9`; the `1.2.8` section stays as the record of what landed, because
> it is what `main` contains.

### Fixed

- **A destination whose `minLevel` was not one of the six levels received NOTHING, silently.**
  `readonly minLevel?: LogLevel` is a compile-time claim, and a JavaScript consumer — or a
  miscast one — can return any string; `'verbose'` is a real NestJS level name and a natural
  thing to write. `pino.multistream` does not reject an unrecognised level: it builds without
  complaint and the entry then matches nothing. Measured on a sink configured that way: **0 of 3
  emitted entries delivered**, while the registry recorded it as covering the module level,
  because `LOG_LEVEL_PRIORITY.indexOf` returned `-1` and lost the comparison. A destination
  believed healthy and receiving, receiving nothing, is the worst failure this library has.
  `safeMinLevel` now validates the value against the canonical list and treats an unrecognised
  one as absent, so the destination falls back to the module level and keeps receiving.
  `validateOptions` already held `options.level` to that same list; this is the check reaching
  the one place it had not.

  **On upgrade this changes your log volume, upward, and it will not look like a fix.** A sink
  that was configured with an unrecognised level and was therefore silent starts delivering at
  the module level the moment you install this version. Read as a graph, that is a step change in
  ingestion cost arriving with a patch; read correctly, it is entries that were always supposed
  to be delivered and never were. If you see one, check that destination's `minLevel` before
  treating it as a regression — the value has to be one of `'trace'`, `'debug'`, `'info'`,
  `'warn'`, `'error'` or `'fatal'`. `'verbose'` and `'log'` are NestJS level names, not Pino
  ones, and are the likely culprits for anyone arriving from `LoggerService`.

- **A write returning a thenable that is not `instanceof Promise` no longer takes the synchronous
  path, where its rejection escaped and its entry could be discarded.** `instanceof` is realm-local:
  it answers `false` for a promise built in another realm — a worker, a `vm` context — and for any
  structurally valid thenable. Measured, both:

  ```
  thenable instanceof Promise?                    false
  promise from another realm instanceof Promise?  false
  Promise.resolve() assimilates both?             true
  ```

  Such a write took the branch meant for synchronous sinks: the stream callback fired immediately, a
  later rejection surfaced as an **unhandled rejection** instead of a reported
  `LOGGER_DESTINATION_WRITE_FAILED`, and the write was never counted as in flight — so `1.2.8`'s
  readiness check could tell a buffering destination that delivery was proven and let it discard its
  only copy of an entry that was about to fail. Losing an entry is the one outcome this path does not
  accept.

  The branch is now on `undefined`, which is what the declared `void | PromiseLike<void>` actually
  distinguishes, and the result goes through `Promise.resolve` — which assimilates both shapes.
  Synchronous writes keep the synchronous path, so back-pressure is unchanged.

  This library learned the realm-local lesson once already, from `instanceof Error`, which is why
  `isErrorLike` exists. The same mistake sat one file away.

### Breaking

- **`ILogDestination` declares `void | PromiseLike<void>` instead of `void | Promise<void>`,** on
  `write`, `onInit`, `onRegistryReady` and `onShutdown`. The fix above handles a thenable at runtime;
  the public type still forbade one, so a TypeScript consumer could not return the very shape the
  release claims to support — the tests needed casts precisely because of that gap, and the casts are
  gone.

  **This is source-breaking for CALLERS, and an earlier draft of this note wrongly said it was not.**
  Widening what an implementation may return necessarily narrows what a caller receives: `PromiseLike`
  exposes only `then`, so code that called `.catch()` or `.finally()` on the result no longer type-checks.

  The call has to be narrowed first, in both versions: `write` has always been able to return
  `void`, so `.catch()` was never available on the bare call.

  ```ts
  const result = destination.write(payload)

  // before — `result` narrowed to `Promise<void>`, so `.catch` was there
  if (result !== undefined) result.catch(handle)

  // after — it narrows to `PromiseLike<void>`; assimilate to get `.catch` back
  if (result !== undefined) Promise.resolve(result).catch(handle)
  ```

  There is no type that gives implementations the freedom and callers a full `Promise`; this release
  chooses the implementations, because a destination that cannot be written in the first place is the
  worse failure.

### Fixed

- **A throwing `minLevel` getter could abort application bootstrap.** `effectiveLevelOf` reads the
  consumer-defined `minLevel`, and `readonly minLevel?: LogLevel` does not stop it being a getter.
  It is read on BOTH branches of the init loop — including inside the catch that exists so a failing
  destination cannot stop the application from starting — so a throw there took the app down at
  start-up and stranded every destination after it. The read is guarded inside `effectiveLevelOf`,
  which covers every call site at once, and falls back to the module level: what a destination
  without a `minLevel` gets anyway. Same defect class as the `name` getter, in the sibling property.

  The registry was not even the FIRST reader. `pino-factory` builds the multistream entry from
  `destination.minLevel` at provider-construction time, outside any guard and before any lifecycle
  hook — so a hostile getter failed the factory and the application never started, earlier than any
  fail-soft path could contain it. Found by sweeping every consumer-defined property read in
  `src/server` rather than by fixing the site that was reported: eight of the nine were already
  inside a `try`, and that ninth one made the registry fix unreachable in practice. Both sites share
  one `safeMinLevel` now, and it PINS the first answer per destination.

  Guarding the read stops the throw but not the DISAGREEMENT. Nothing makes the getter pure, and two
  independent consumers read it: the factory, which fixes the multistream entry's level, and the
  registry, which records the same destination's health level. A stateful getter answering `info` to
  one and `error` to the other would let an `error` sink be credited with covering held `info`
  entries, and a buffering destination would discard its only copy of them — a loss path, not an
  inconsistency. Pinning makes the two agree by construction; `readonly minLevel?: LogLevel` says it
  should not change anyway.

- **The shutdown reporter could be made to forge a second stderr record.** Its guard used
  `escapeControlCharacters`, which preserves newlines ON PURPOSE because a stack trace is
  legitimately multi-line — but it was applied to `cause.message` when no stack existed, and to any
  non-Error thrown value. A destination rejecting with `'failed\n[forged entry]'` therefore wrote a
  second raw line that an operator reads as a genuine record. The two escapers are not
  interchangeable: a stack goes through `escapeControlCharacters`, a message or a non-Error value
  through `toSingleLineMessage`. The regression asserts the emitted text is ONE line, not merely that
  an escape appears in it.

- **A failing `onShutdown` could abort the teardown of every destination behind it.** The registry
  built its stderr report by coercing the thrown value ABOVE the guard: reading `stack`/`message` on
  an `Error` with hostile getters, or `String(cause)` on a value with a throwing `Symbol.toPrimitive`,
  throws from inside the very `catch` that exists to keep one bad sink from mattering. The throw then
  propagated out of `onApplicationShutdown`, and every destination still queued lost its flush —
  turning one destination's bad error object into lost entries everywhere.

  The coercion is now inside its own guard, falls back to `UnknownError` when the value cannot be
  read at all, and the text is escaped like every other terminal-bound path. The regression test
  asserts that the SECOND destination still shuts down, not merely that nothing threw: continuing the
  teardown is the property that matters. Reverting the guard makes it fail — verified, not assumed.

  **The same gap existed at every other reporting call site, and the first fix only closed one of
  them.** `reportWriteFailure(destination.name, …)` in the write adapter and `reportInitFailure`
  in the registry both read the name at the call site — inside the catch — so a hostile getter turned
  a contained write failure into an unhandled rejection, and a failed `onInit` into an aborted
  bootstrap, contradicting the comment one line above it that the library never throws to abort boot.
  A shared `safeDestinationName` now performs that read under a guard, and every reporter uses it.

  The destination's own `name` is read inside a guard as well, and a separate one:
  `readonly name: string` does not stop a consumer implementing it as a getter, and reading it at the
  call site would have left it inside the `catch` with the same cost. That second gap was found by
  reviewing the fix for the first — the correction had reproduced the defect one layer up.

  The control-character escaping on this path is now asserted rather than assumed. Every shutdown
  test used plain ASCII, so replacing the escaper with an identity function would have left them all
  green — a 100% mutation score does not cover a transformation no test observes. The new case emits
  a stack containing an ANSI escape and a C1 character, and asserts that those are neutralized while
  the stack's own newlines survive.

  Found by a review comment on the DOCUMENTATION examples. The examples mirrored the implementation
  faithfully, which is exactly why the defect was worth chasing back into `src/`: a guarded writer
  never guarded the arguments handed to it, and that had been true in three places.

### Documentation

- **Snippets that referenced symbols which were not there are now caught by a parser, not by
  eye.** Five review rounds each found another documented example using `safeMinLevel`,
  `LOGGER_OPTIONS_TOKEN`, `PREVIEW_LENGTH`, `this.reportShutdownFailure` or an outright invented
  `RESERVED_LOG_KEYS.LOGGER_DESTINATION_SHUTDOWN_FAILED` with nothing to resolve them. `pnpm
check:docs` parses every TypeScript block — both `ts` and `typescript` fences — and fails on
  three things: a symbol this package declares in `src/` used without being imported or declared,
  a `this.member` the class shown does not define, and a `CONSTANT.KEY` the real constant does not
  have. It reads the syntax tree rather than the text, so a name in a comment is a mention and not
  a use. It runs in CI and in `prepublishOnly`, because a gate nothing executes is not a gate.

  The 43 pre-existing cases in the planning documents sit in a baseline that shrinks and does not
  grow: regenerating writes the intersection with what still reproduces, so a defect introduced in
  the same edit is never adopted, and an entry that stops reproducing fails too rather than
  lingering. Widening what the check looks at is the one case where the list legitimately grows,
  and it takes a separate `--adopt-new` flag so that decision is stated rather than taken
  silently.

- **The destinations guide credited the wrong component with building the fan-out.** It said
  `DestinationRegistry` wraps each destination into the `pino.multistream` array; that happens in
  `buildPinoInstance` (`src/server/pino-factory.ts:574`), and the registry owns the lifecycle hooks
  and the health record instead. The mistake was not only prose — the snippet's relative imports
  were written as `../utils/...`, which resolve only from `services/`, so following the guide gave
  paths that do not exist from where the code actually lives.

- **The specification gave the wrong reason for reporting init failures on stderr.** It said Pino
  was not yet wired at that point. It is — the instance is built during provider construction,
  which is why the same method emits `LOGGER_BOOTSTRAP_OK` through the logger a few lines later.
  The actual reason is the fan-out: the logger writes to the very set containing the sink that
  just failed. An implementer reading the old text would have inferred the wrong lifecycle order.

- **The shipped `README.md` no longer teaches the old contract.** Its `ILogDestination` reference
  still declared `Promise<void>` on `write`, `onInit` and `onShutdown`, and omitted `onRegistryReady`
  entirely — so the one document most consumers read described types incompatible with the interface
  and hid a hook from anyone who buffers. It ships inside the package, which makes it the copy that
  matters most.

- **Overflow was only reported when a later flush failed.** A request that stalls long enough to
  overflow the cap and then SUCCEEDS runs no catch at all, so the discarded entries were lost with
  nothing said — the opposite of the policy stated one paragraph above. Both examples report the
  dropped count on every settlement, not only from the failure path.

- **A guarded WRITER does not guard the arguments handed to it.** The documented adapters called
  `writeStderrSafely` with an interpolated `${String(err)}`, and that coercion runs before the call:
  an unknown rejection value with a hostile `Symbol.toPrimitive`, or an `Error` whose `message` getter
  throws, takes the handler down before `callback()` — an unhandled rejection produced from inside the
  containment. The previous release note credited the safe writer with a protection it never had.
  Every documented adapter now uses `reportDestinationFailure`, which does the coercion inside its own
  guard and escapes control characters.

- **A raced timeout is not a timeout.** The database example briefly carried a `Promise.race`
  deadline, which settles the AWAIT without cancelling the query: the batch would be requeued while
  the original `createMany` was still running, the next flush would start a second one, and a slow
  database would accumulate concurrent inserts of the same batch — duplicates, not just delay. The
  bound belongs at the driver, where it aborts the statement server-side (`statement_timeout` on the
  connection string), and the example says so instead of demonstrating a race. The HTTP example keeps
  `AbortSignal.timeout`, which does cancel.

- **Retaining a failed batch forever is a memory leak.** Requeueing on failure while `write` keeps
  appending is an unbounded queue: a sustained outage ends in an OOM, which loses every held entry
  AND the application. Both worked examples now cap the buffer and drop the OLDEST beyond it — the
  newest entries describe the incident — and report the dropped count rather than discarding
  silently. A destination that cannot lose anything is told to use a durable spool, not a buffer.

- **Four defects in the specification's own examples**, all from wiring `DestinationHealth` through
  them: the factory call site still passed the old three arguments, so a `LogLevel` landed where the
  health tracker was expected; the adapter never checked `isFailed`/`shouldRescue`, though the
  fan-out builds a stream for every registered destination and that branch is what keeps a
  failed-init sink out of it; the new provider dependency omitted the explicit `@Inject` this
  repository requires because tsup strips decorator metadata; and the shutdown loop contained
  failures with `Promise.allSettled` while reporting none of them, contradicting the guarantee the
  destination examples state.

- **The consumer-facing stderr guard reintroduced a defect the library had already fixed.** It
  remembered `guarded = true` in a boolean, which goes stale the moment anything else removes the
  listener — a test doing cleanup is enough — and every later EPIPE is uncaught again. It also
  treated ANY existing `'error'` listener as proof the stream was safe, though a consumer's handler
  may rethrow. `safe-stdio.util.ts` arrived at the right shape after exactly this: check whether OUR
  listener is in `stream.listeners('error')`, and only ever add. The documented helper now does the
  same.

- **The Loki example discarded its batch on every HTTP error.** `fetch` rejects only on a
  network-level failure; 401, 429 and 500 resolve normally, so the retention path added for it never
  ran on the failures a log sink actually sees. It checks `response.ok` and throws now. Its timer
  also still detached the flush directly, which the same commit had fixed only in the Postgres
  example.

- **A background flush was invisible to shutdown.** Both examples now chain background flushes into
  one tracked promise and `onShutdown` awaits it before the final drain: a flush that fails requeues
  its batch, and without the await those entries sit in a buffer nobody drains again.

- **The specification formatted failure reports inline instead of using `reportDestinationFailure`.**
  An `Error` with a throwing `message` getter — or a non-Error with a throwing coercion hook — makes
  an inline `String(cause)` throw from inside the very handler that exists to contain failures, and
  the inline form also skips the control-character escaping applied to remote-derived text. All four
  reporting sites in the document now go through the helper that does the coercion inside its own
  guard.

- **The batch-retention fix introduced a crash path of its own.** Making `flush()` rethrow is right
  for the shutdown caller, which awaits it — and wrong for the two background callers, which detach
  the promise. A detached rejection is an unhandled rejection, which terminates the process on
  Node 24: a loss path traded for a crash path, in the same commit that closed the loss. The two
  detached call sites now go through a `flushInBackground()` that swallows what `flush` already
  retained and reported, while `onShutdown` still awaits `flush` directly, where the rejection has
  somewhere to go.

- **The Loki example was still discarding its batch** — the same defect as the Postgres one, one
  section earlier, with `// Fail soft` written over it. Fail-soft means not crashing the host; it
  never meant dropping the entries. It retains and reports now, and the guarded stderr helper both
  examples use is defined once, ahead of its first use, instead of being named and left undefined.

- **The documented adapters recorded a failure only after the promise rejected**, leaving the
  in-flight window the implementation closes with `markWritePending`/`markWriteSettled`. Readiness
  can be computed while a write is still pending; without the pending count it reads as silent
  success, and a buffering sink discards its copy moments before that write rejects.

- **The specification's registry example referenced members it did not declare** — `this.active`,
  `this.health`, `this.effectiveLevelOf` — so the authoritative document showed an implementation
  that would not compile. It now declares them, and its shutdown loop iterates the ACTIVE subset
  rather than every registered destination, matching the implementation: a sink whose `onInit`
  failed may never have acquired what `onShutdown` would close.

- **The documented adapters reported a failed write but never RECORDED it.** The prose added with
  them says the adapter "contains it, records it and reports it"; the examples did the first and the
  third. Recording is the half that prevents the loss: without `markWriteFailed`, readiness still
  counts the sink as having taken the entry and another destination may discard the copy it was
  holding. The examples now take the health tracker and mark the sink before reporting.

- **The worked Postgres destination still lost a batch, in the example that demonstrates not losing
  one.** Removing the `try/catch` from its `write` was not enough: the flush it triggers runs after
  that `write` returned, and `flush()` ended in `catch { /* fail-soft */ }`, discarding every entry
  in the batch while the adapter had already recorded them as taken. A background flush is the one
  failure a destination must handle itself — so it now returns the batch to the buffer, reports it,
  and rethrows so the caller sees it. The stderr helper it uses is written out in full, because the
  library's guarded one is internal and a consumer cannot import it.

- **The specification contained two incompatible lifecycle contracts.** The `onRegistryReady`
  guarantee added above says the hook runs for every registered destination; the `DestinationRegistry`
  example further down truncated the registered list to the survivors of `onInit` and never called
  the hook at all. The example now keeps the registered set, writes only to the active subset, and
  awaits the hook for every destination with per-destination isolation.

- **The guide told destinations to swallow their own write failures — a loss path, in the document
  that defines the fail-soft contract.** "Catch every error in `write` and log it via
  `process.stderr.write`" reads as prudence and is the opposite: a swallowed failure looks like a
  successful write from outside, so `markWriteFailed` never runs for that sink, readiness can then
  credit it with entries it dropped, and ANOTHER destination discards the held copies it was keeping.
  The entry stops existing anywhere — exactly the outcome this release exists to prevent. The advice
  is now to let the failure reach the adapter, which contains it, RECORDS it and reports it. Two
  anti-pattern entries carried the same instruction, and the worked Postgres destination practised
  it; all three are corrected.

- **Every reporter in the documented examples wrote to `process.stderr` directly.** The guide
  explains, three sections earlier, that a closed pipe reports EPIPE asynchronously and kills the
  process — which is why `safe-stdio.util.ts` exists. The containment helpers added one commit ago
  ignored that and would have traded a contained destination failure for an uncaught exception. The
  library's own paths now route through `writeStderrSafely` in every example. The consumer-facing
  examples do not, because that helper is internal and unexported; they point at the EPIPE note
  instead, which is the honest instruction for code outside this package.

- **The technical specification did not state that `onRegistryReady` runs for a destination whose own
  `onInit` rejected.** It runs for every registered destination, verified against
  `notifyRegistryReady`, and a sink that failed to initialize is exactly the one most likely to be
  holding entries it now has to resolve. Left unstated, an implementer would reasonably assume the
  opposite and strand them.

- **The drain contract described a return value `_write` does not have.** It said the adapter signals
  backpressure by `_write` returning `false`; `_write` returns `void`. Deferring its callback is the
  actual mechanism — the chunk stays in flight, the internal buffer grows, and it is the PUBLIC
  `writable.write()` that returns `false` at `highWaterMark`. The conclusion the section drew was
  right and the model under it was not, which is the kind of text a destination author reasons from.

- **The documented adapter examples contradicted the fail-soft contract they were illustrating.**
  They routed a failed write into `callback(err)`, and the guide listed that as an advantage — "errors
  are propagated as a callback err (not as an exception that crashes the app)". A `Writable` given an
  error in its callback emits `'error'`, which with no listener terminates the host. The production
  adapter has always done the opposite, and says so in a comment one line above the code: contain the
  failure, report it on stderr, complete the write as successful. Every example, and the two prose
  lines that recommended the pattern, now match it.

- **Every documented `destinationToStream` example branched on `result instanceof Promise`** — the
  exact defect fixed above, in the snippets that teach people how to write a destination. A reader
  implementing against the guide, the specification or the plan documents would have reproduced the
  escaped rejection and the lost entry. All of them now branch on `undefined` and assimilate with
  `Promise.resolve`.

  These two were found only because a review kept pulling the same thread. Correcting the interface
  and the four excerpts that restate it still left the README and every worked example behind: a
  contract lives in more places than the ones that quote its signature.

  So the rule is now a gate rather than a habit. `check:published` compiled only README blocks that
  **import** the package, on the reasoning that naming the API is not a claim about it — which left a
  block that _re-declares_ an exported type unchecked, and that is exactly where the README drifted.
  It now compiles those too, with three assertions because each covers what the previous one cannot:
  mutual assignability catches a changed return type; key parity catches an omitted member, which is
  assignable in both directions and is how the absent `onRegistryReady` survived; per-member type
  identity catches a changed PARAMETER, which stays bivariant even under `strictFunctionTypes`.

  Both of the later assertions were added because a measured version of the gate let a real drift
  through: the first passed a README declaring `write(payload: unknown)`, and the second — comparing
  members as `T[K]` — passed one that dropped `readonly`, because indexed access discards property
  modifiers. Each hole was reproduced against the version that had it before being closed, and each
  assertion is verified the same way: introduce the drift, watch the gate name it, restore.

- **`heldEntriesDeliveredElsewhere` is documented as best-effort rather than as proof.** The JSDoc
  said `true` requires no write still in flight, which reads as complete accounting — while the
  `1.2.8` note already admitted that writes queued inside the `Writable` adapter are invisible until
  `destination.write()` is called. Both statements shipped in the same release, and they contradict
  each other.

  Calling it best-effort was not enough on its own: the surrounding prose still framed the decision
  as "discard only on proof", which is the same contradiction one paragraph up. The contract is now
  stated as what it is — a **deduplication signal**, where `true` means the smaller risk is dropping
  the held copy, not that the entry is safe. The library's own destinations dedupe on it because a
  duplicated boot line is a smaller harm than a lost one; a destination that cannot tolerate any loss
  is told to ignore the flag and always emit. The guide, the specification and the JSDoc now say the
  same thing, so a reader meets one story instead of three.

  Reframing the parameter was still not the end of it: `PrettyDevDestination` went on calling the
  same value "a proven fact" in one comment and instructing the hook to "discard only what is proven
  delivered" in another, and this changelog kept the word too. One class saying both things is worse
  than either alone — "proven" invites a destination author to discard with full confidence, which is
  precisely the loss this release refuses. The vocabulary is now one word everywhere: a signal, with
  the queued-write blind spot named where the decision is taken.

## 1.2.8 - 2026-08-15 (merged, never published)

### Fixed

- **A pretty destination registered alongside another sink no longer prints every boot entry twice.**
  The fan-out hands each entry to every registered destination, so entries buffered before
  `PrettyDevDestination.onInit` had ALSO been delivered to the co-destination. When the pretty sink
  then failed to initialize, it drained its buffer raw to stdout, producing a second copy of every
  boot line. Measured on the supported
  `[DefaultStdoutDestination(), PrettyDevDestination()]` pair: two occurrences of one entry.

  **You were affected only if you registered pretty ALONGSIDE another destination** — the shape a
  derived backend reaches by adding an HTTP or file sink beside pretty for local development. A
  one-element `destinations` list is structurally immune, because the option REPLACES the default
  sink rather than adding to it, so pretty-alone and stdout-alone can never produce the pair.
  Worth stating explicitly: "duplicated boot lines" is not a symptom from which a reader would guess
  the triggering configuration.

  The destination could not decide this alone: at `onInit` failure it has no way to know what became
  of the entries. The decision moves to a new optional `ILogDestination.onRegistryReady`, which the
  registry calls once every `onInit` has settled.

  **The policy is: prefer a duplicated line over a lost one.** The hook carries ONE signal — whether
  another live sink appears to have accepted everything this destination accepted — and the
  destination dedupes only on that. `true` requires all of: another destination, initialized, at or
  below this level, with no write failure and nothing still in flight. Anything less certain reads as
  `false`, and the entries are emitted.

  An earlier draft handed over three hints and let the destination judge. Every judgement had a
  losing branch, and review found them one at a time: trusting "a sink survived" lost entries to a
  sink at a higher level; trusting the level lost them to a sink that was itself the asker; then to
  one whose writes were throwing; then to one whose write had not settled yet. Collapsing to a single
  signal is what removed the class, rather than the four instances.

  In the configuration that motivated this — pretty beside `DefaultStdoutDestination` — nothing
  duplicates: the stdout sink is live at the same level, the signal reads `true`, and the held copies
  are dropped. Duplication is left wherever the signal cannot be given, which is exactly where
  discarding would risk silence.

  **One narrow gap is known and left open rather than papered over, and it is the reason the value is
  a signal and not a proof.** The accounting covers writes this library has SEEN — resolved, rejected,
  or in flight. A write still queued inside the `Writable` adapter, behind a slow async destination
  that has not been called yet, is invisible to it: the signal can read `true` while that entry has
  not reached the sink. It will normally arrive (it is
  queued, not lost); the residual risk is a queued write that later fails, and the entry existed only
  in a buffer that was discarded on the strength of a different sink's record. Closing it means
  readiness waiting for every pre-ready stream to drain, which is a larger change than the boot-time
  cosmetic defect this whole path exists to fix. Stated here so a consumer can weigh it, rather than
  implied by a guarantee that does not quite hold.

  **One case is NOT deduplicated, and the first draft of this note claimed it was.** A shutdown that
  happens before the registry's `onModuleInit` ran — the application aborting mid-bootstrap — still
  drains the buffer raw. The multistream is wired by a provider factory while NestJS assembles the
  graph, so entries can already have reached a co-destination by then, but the readiness hook has not
  run and the destination has no way to learn that. It drains, because between a duplicated boot line
  and a lost one this library picks the duplicate. Narrowing the claim rather than widening the fix:
  making that path registry-aware would require the registry, which by definition has not run.

  Reported by Copilot on the `1.2.6` pull request, in a review body rather than as an inline
  comment — see the note below.

### Security

- **`messageFormat` interpolates every placeholder except `{msg}` raw, and that reopens terminal
  log forging.** This library normalizes line separators and control characters in `msg` and in the
  stack, never in metadata — escaping data would mean rewriting what a consumer asked to be logged.
  `pino-pretty` substitutes whatever the field holds, so a newline in an interpolated field splits
  one entry into two, and the second reads like a genuine record. Measured with a newline in
  `context`:

  ```
  lines produced by ONE entry: 2
    1: "[10:35:14.484] INFO: [Auth"
    2: "[10:00:00.000] INFO: FORGED admin promoted] real entry …"
  ```

  The option stays — rejecting non-`msg` placeholders would remove the feature, and the interpolation
  happens inside `pino-pretty` where this library cannot escape it. What changes is that the JSDoc
  now says so, and the README no longer recommends the pattern without the warning: interpolate only
  fields your own code sets, never one carrying user input.

### Documentation

- **`hideObject` is scoped to the pretty destination, not to the entry.** The doc said a field hidden
  there "is not visible anywhere", which holds only when pretty is the sole destination. Registered
  alongside another sink, that sink still receives the complete entry.

- **The `safe-stdio` specs no longer leave `'error'` listeners on the shared process streams.** They
  did so deliberately, with a rationale that the same pull request had already made stale: cleanup
  had once broken the guarantee under test because the module remembered which streams it guarded,
  and `ensureGuarded` was then changed to inspect the actual listener list. Every
  `isolateModulesAsync` load installs a distinct handler, so the file accumulated one per case on a
  stream that outlives the suite — where a later spec asserting an unhandled stream error propagates
  would be silently satisfied. Each block now restores its exact baseline, and asserts that it did.

- **A process note, recorded because it cost two releases.** Copilot reports some findings inside a
  `Suppressed comments` block in the review BODY, where they never become review threads. Checking
  `reviewThreads` for `isResolved == false` — the documented way to avoid trusting the page — reports
  zero open and is telling the truth about threads while missing these entirely. Ten such findings
  sat unread on the `1.2.6` pull request, including the two fixed above. Reviews are now read
  alongside threads.

- **A hand-built `PinoLoggerService` is not this library's behaviour, and the constructor doc used to
  invite one without saying so.** `new PinoLoggerService(pino({...}, sink))` does not throw — the
  parameter default exists for exactly that — but the Pino instance you built has none of the wiring
  `buildPinoInstance` installs, and the omissions are silent. No `err` serializer, so the `cause`
  chain **disappears entirely**: no marker, no warning, and a shape that reads as "the field was
  never set". Also no name-based redaction, no trace-context mixin, no size bound.

  Found the honest way: a consumer hand-built one to check whether a `cause` carried its `code`,
  measured absence, and went to read the built `dist` before reporting it — where they found their
  harness was the cause. The doc now names what such an instance lacks and points at booting the
  module for a faithful one.

- **What redaction covers, stated as a boundary rather than left to be inferred.** It matches field
  NAMES, not values: a secret under a covered name is censored at any depth, and the same secret
  embedded **inside a string** under an uncovered name travels intact. Scanning values for
  secret-shaped text would mean rewriting what a consumer asked to be logged, wrong in both
  directions and silently — so the boundary is real and belongs in the open. It matters more since
  `1.2.7`: preserving an error's own fields at every depth makes whatever a `cause` carries more
  visible, including what should not be there.

  The README also now says which redactor governs what — `redactStrategy` covers the consumer's
  payload, their child bindings and any serializer they supply; the built-in `err` serializer is the
  library's own output and is always name-walked, because `fast-redact`'s four-wildcard ceiling
  cannot reach a serialized `cause` chain.

- **The `1.2.7` notes used `a catch in main.ts` as the example, and it is the wrong one.** Not false
  as a general statement — a handler that wraps and logs does exist — but it became the canonical
  example of the motivating case, and for the consumer who reported that case it describes a path
  that does not exist: their config validation rejects inside `NestFactory.create`, before the
  logger is attached, and reports through `console.error` on stderr without touching the serializer.
  A reader anchors on the example. Now "any handler that wraps what it caught before logging it".
  Corrected in the README and in the `1.2.7` entry; the `v1.2.7` tag annotation is left as published,
  since rewriting a published tag is worse than the imprecision it would fix.

## [1.2.7] - 2026-08-15

### Security

- **Serializer output is redacted by name under `redactStrategy: 'paths'` too.** Carrying an
  error's own properties at every depth of the `cause` chain (below) opened a hole in that legacy
  mode: the name walk is a pass-through there, so redaction fell entirely to `fast-redact`, and
  `DEFAULT_REDACT_PATHS` reaches `*.*.*.*.password` — four wildcard levels. A serialized cause chain
  goes deeper. Measured on the built artifact with a password on the deepest link of
  `err.errors[0].cause.cause`:

  ```json
  { "cause": { "name": "Error", "message": "deep", "password": "LEAK-deep" } }
  ```

  Confirmed absent from `1.2.6`, where the field was not carried at all — so this was a regression
  introduced inside this release rather than an inherited one, and it never reached a published
  artifact.

  `redactStrategy` is the consumer's choice about **their own payload**; what a serializer
  synthesizes is this library's output, and the name walk — which has no depth ceiling — now covers
  it either way. The caller's record is untouched by this: `'paths'` still means exactly what it
  documented, four-level ceiling included, and the e2e case that pins that ceiling is what caught
  the first attempt at this fix collapsing both hooks onto one redactor.

  Reported by Copilot on the pull request that introduced the deeper copy.

- **An own `__proto__` key on an error is now stored as data instead of being applied as a
  prototype.** The own-property copy assigned each key, and `__proto__` is an accessor inherited
  from `Object.prototype` — so the assignment walked the chain, invoked that setter, and replaced
  the sanitized node's prototype. An error-like object arriving from JSON (a worker boundary, a
  queue, an HTTP body) carries `__proto__` as an ordinary own enumerable key, and `Object.entries`
  hands it over like any other.

  Measured rather than assumed. `Object.prototype` itself is never touched, so this is prototype
  injection into a single log node rather than global pollution, and with a JSON-sourced payload the
  emitted line was unchanged — `JSON.stringify` ignores inherited fields. The live hazard is the
  node: given `{"__proto__": null}` it loses `hasOwnProperty` and `toString`, which then **throw**
  for anything downstream that touches them, inside the one path whose contract is that logging
  never crashes the application.

  The copy now defines an own data property, which makes the key inert and keeps its value — an
  error that genuinely carries a `__proto__` field gets it logged as the data it is. Reported by
  Copilot on the pull request that introduced the deeper copy.

### Documentation

- **`ignore` needs an escaped dot for `event.name`, and every example here taught the opposite.**
  `pino-pretty` reads a dot as a nested path, and this library emits `event.name` as a literal
  top-level key — so `ignore: '…,event.name'` looks for an `event` object with a `name` inside,
  finds neither, and hides nothing without a word of complaint. Measured on one entry with only the
  option changing:

  ```
  ignore: '…,event.name'    → INFO: msg {"logKey":"X","event.name":"x"}   ← still there
  ignore: '…,event\\.name'  → INFO: msg {"logKey":"X"}                    ← hidden
  ```

  Found by a consumer who copied the `1.2.6` example verbatim, configured it, and saw the field
  still on screen. The escaped form is now in the `PrettyViewOptions` JSDoc — where an editor's
  autocomplete shows it, which is where someone actually is when writing the option — in the README,
  and in the `1.2.6` example itself, which is corrected rather than left to keep teaching it.

### Fixed

- **An error's own properties now survive at every depth of the `cause` chain, not just at the top.**
  `code`, `statusCode` and any domain field an application attaches were copied onto the error handed
  to the log call and **dropped the moment that same error was wrapped as someone else's `cause`** —
  which is what any handler that wraps what it caught does before logging it. Measured on the
  published `1.2.6`:

  ```json
  {
    "type": "Error",
    "message": "bootstrap failed",
    "code": "EBOOT",
    "cause": { "name": "Error", "message": "config invalid" }
  }
  ```

  The inner error carried `code: "BYMAX_CONFIG_VALIDATION"` and an `issues` array holding one entry
  per invalid variable. Both vanished. The reporting consumer framed the severity exactly right:
  because `message` survives and their message is the full aggregated report, **the human stayed
  served while the machine went blind** — the text an operator reads was intact, and the fields an
  alert or a dashboard keys on were gone.

  Nothing justified the asymmetry. The reason own properties are "part of the contract" at the top —
  `pino.stdSerializers.err` copied them, so dropping them is a silent compatibility loss — is the
  same reason one level down, and a wrapped error is the common case rather than the exotic one.
  They still never shadow a field the serializer derives, and they still pass through the same
  name-based redaction and size bound as any other serializer output.

  Found by following up an asymmetry noticed while answering a consumer's question about how to pass
  an error through the NestJS bridge — not by a bug report.

### Changed

- **The own-property copy lives in one place instead of two.** The `err` serializer read the raw
  thrown value and walked its properties itself, duplicating what the sanitizer now does at every
  node; it copies from the sanitized node instead. Same fields, one walk — and no second copy to
  drift away from the first.

## [1.2.6] - 2026-08-15

### Added

- **`PrettyDevDestination` takes a `view`, so the terminal rendering is the consumer's choice.**
  Requested with the measurement that makes the case — one real entry rendered three ways through
  `pino-pretty`, where only the options differ:

  ```
  A) the built-in view                                   7 lines for one entry
  B) singleLine + an extended ignore list                1 line, fields kept
  C) hideObject + messageFormat '[{context}] {msg}'      1 line, message only
  ```

  All of it was reachable in `pino-pretty` and none of it was reachable through this library, which
  hard-coded five options and read only `minLevel` from its constructor.

  ```ts
  new PrettyDevDestination({
    view: { singleLine: true, ignore: 'pid,hostname,service,deployment,event\\.name' }
  })
  ```

  `PrettyViewOptions` covers `singleLine`, `ignore`, `hideObject`, `messageFormat`, `translateTime`
  and `colorize`. **Additive** — every field defaults to what it rendered before, so
  `new PrettyDevDestination()` is unchanged.

  **`destination` is deliberately not exposed.** The library owns where entries go; a redirected
  stream would route around the multistream fan-out and the last-resort rescue. It is absent from
  the type AND applied after the consumer's options are spread, so an untyped JavaScript caller
  cannot smuggle one in either — omitting it from a type is a suggestion, ordering the spread is the
  guarantee.

  The options bag is this library's **own** interface rather than `pino-pretty`'s `PrettyOptions`,
  and that is load-bearing rather than stylistic: a type import from the peer emits a hard
  `import { PrettyOptions } from 'pino-pretty'` on line 4 of the published `.d.ts`, so every consumer
  who type-checks without the optional peer installed would hit an unresolved module. That would make
  an optional peer effectively required. Measured on the built artifact.

### Fixed

- **Entries emitted before the pretty transform exists are now rendered, not dumped raw.** A real
  boot put **43 raw NDJSON lines on screen before the first rendered one** — every entry NestJS emits
  while instantiating providers, because the transform cannot be built until `onInit` (loading the
  optional peer is async). Nothing was ever lost, but a developer who had just enabled pretty output
  saw a screen of JSON and concluded it had not worked. That is what was reported.

  Those entries are now held and flushed **through** the transform once it exists, in arrival order.
  Nothing is lost on any path, which is the property the raw passthrough had and the buffer had to
  keep:

  - **init fails** → the held entries are drained raw, because the renderer they were waiting for is
    never coming;
  - **a bound is reached** (1000 entries or 4 MiB, whichever trips first — nothing guarantees
    `onInit` ever runs) → the buffer drains raw _before_ the entry that tripped it, so output stays
    in order rather than replaying old entries after newer ones;
  - **shutdown before init** → drained raw rather than dying with the process.

  The byte ceiling is there because the entry count alone does not bound memory: a payload has no
  whole-record size limit (`maxEntrySizeBytes` bounds what a serializer emits for one field, not the
  entry), so 1000 held entries carrying large metadata could retain far more than the count suggests
  — where the raw passthrough this buffer replaced retained nothing at all.

- **A closed pipe can no longer crash the host, which the `try/catch` around
  `process.stdout.write` never actually prevented.** Every fallback path in this library — the
  last-resort NDJSON rescue, the pre-init drain, the destination failure reports — wrapped its raw
  write in a `try/catch` and documented that as EPIPE protection. It is not, and this was measured
  rather than argued:

  ```
  stdout error listeners at start: 0
  sync result: no-throw          ← the try/catch caught nothing
  UNCAUGHT:EPIPE                 ← arrived later, as an uncaught exception
  child exit code: 42            ← the process died
  ```

  A closed pipe (`node app | head`) reports EPIPE **asynchronously**, through the stream's `'error'`
  event, after `write()` has already returned. Node attaches no default handler, so the emit becomes
  an uncaught exception. The guarantee was asserted in prose and absent from the code, on exactly the
  paths whose purpose is to survive a broken sink.

  Every library-owned write to a process stream now goes through one `safe-stdio` helper that
  installs a swallow-EPIPE handler on first use, covering the asynchronous half; the `try/catch`
  remains for the synchronous half, since either alone leaves a way to die. The handler is found by
  identity rather than remembered, so anything that strips listeners from a process stream cannot
  silently disable the protection permanently.

  **This includes `DefaultStdoutDestination`, and that is the half that actually mattered.** The
  first version of the fix guarded only the fallback paths — the rescue, the drain, the failure
  reports — none of which a healthy application ever takes. The default sink, which is what a
  consumer gets when they configure nothing, still called `process.stdout.write` directly, so the
  ordinary install was exactly as crashable as before. Caught in review and then reproduced against
  the built artifact: `0` listeners, no synchronous throw, `UNCAUGHT:EPIPE`, exit 42. Re-measured
  after the fix: survived, exit 0.

  `PrettyDevDestination` is deliberately **not** guarded by this library. `pino-pretty` receives
  `process.stdout` and attaches two `'error'` listeners of its own; a child piped to a closed reader
  survived and exited 0 with nothing from us on the stream, so a guard there would be code whose
  need is disproven. A test pins that, and goes red if `pino-pretty` ever stops attaching them.

  One consequence worth stating rather than burying: after the first log line, `process.stdout` has a
  swallowing `'error'` listener that belongs to this library, so an EPIPE raised by **your** writes
  to stdout also stops being an uncaught exception. That is the trade — the alternative is the crash
  above — and your own `'error'` listener is never removed or replaced.

  Reported by Copilot against the new pre-init buffer, then a second time against the incomplete
  fix; the same ineffective pattern was already shipped in `1.2.3` and `1.2.5`, so this corrects
  those paths too.

- **A write after a failed init is verifiably dropped, not merely silent.** Adding the buffer made
  "dropped" and "held" observationally identical — the existing case asserted only that nothing
  reached stdout, and buffering produces the same silence. A **cold** mutation run caught it
  (the incremental runs had been reporting 100% while the cold run read 99.62%, with all three
  survivors in this file). The case now shuts down after the failed init, which drains anything
  still held: a merely-buffered entry surfaces there, a dropped one does not.

## [1.2.5] - 2026-08-14

### Fixed

- **An `Error` handed to the NestJS logger methods is no longer silently dropped.** Reported from a
  real run rather than a unit test. `@bymax-one/nest-auth` logs the cause the way every caller does,
  an SMTP `STARTTLS 502` failed, and this is what came out:

  ```js
  // the call site, nest-auth
  this.logger.error(`delivery failed for "${subject}"`, error)
  ```

  ```json
  {
    "level": "error",
    "context": "DefaultAuthEmailProvider",
    "msg": "delivery failed for \"Verify your email address\""
  }
  ```

  No `err`, no `stack`, no warning. The cause existed the whole time and was discarded. The dispatch
  is fire-and-forget, so the HTTP response was `204` while nothing had been delivered: **the log was
  the only surface where that failure could appear, and it appeared without its reason.** In CI you
  can raise the level and re-run; in production nobody runs at `debug`, so the reason was never
  written at all.

  Neither side was obviously wrong, which is what made it survive. NestJS types the slot as
  `error(message, stack?: string, context?: string)`, so this library read a string and discarded
  anything else — implementing the contract faithfully. Passing the `Error` itself is what callers
  actually do, because every other logger in the ecosystem accepts it.

  **Measured before the fix: eleven of the twelve level/position combinations lost the `Error`.**
  Only `error(err)` survived — every other level (`log`, `warn`, `debug`, `verbose`, `fatal`) routes
  through a shared helper that handled no `Error` in either position. `fatal` was the worst of them,
  being the level a caller reaches for when the process is about to die.

  An `Error` anywhere in the variadic tail is now attached as `err`, the same field the leading-`Error`
  branch already wrote, at every level. A trailing _string_ is still the `stack`, and `stack` is never
  populated from an `Error` — the `err` serializer derives it, so writing both would emit the same
  trace under two names.

  **Detection is structural, not `instanceof`.** The first version of this fix used
  `instanceof Error`, which is realm-local — so it would still have dropped a genuine `Error` built in
  a `vm` context, and one already normalized into a plain `{ name, message, stack }`, which is what
  `HttpExceptionFilter` produces and what any error crossing a process or worker boundary becomes.
  That is the population most likely to be carrying the reason something failed, and this repository
  had already recorded the same lesson in `sanitizeError` ("too narrow, and the gap was a live
  defect"). The bridge now shares `isErrorLike` with `sanitizeError`, so the two cannot disagree about
  what an error is. The bar stays deliberately narrow — string `name` AND string `message` — so an
  ordinary metadata object is not mistaken for a cause.

  **Two output changes to expect, since "additive" would overstate it.** Nothing is removed or
  renamed, and a caller passing a string stack is untouched. But a caller who was passing an `Error`
  necessarily sees a difference, because that is the defect:

  - entries that silently dropped a cause now carry an `err` object — a **new field** on lines that
    previously had none, which a strict log-pipeline schema will see;
  - `warn(new Error('x'))` and the other non-`error` levels now emit `msg: "x"` instead of
    `msg: "Error: x"`, matching what `error(new Error('x'))` already produced. A query grepping for
    the `"Error: "` prefix on those levels will stop matching.

  Both are the point of the change rather than side effects, but neither is invisible.

  Scope, as measured by the reporting consumer across the ten `@bymax-one/*` packages that backend
  installs at its pinned versions: **37 affected call sites, all of them in `nest-auth`**, none
  elsewhere. Two are security-relevant — a breach check that fails open and logs that it admitted a
  password it could not verify, and the `onRefreshTokenReuseDetected` hook, the tripwire for a stolen
  token. Both said something went wrong and threw away what.

### Documentation

- **The `pnpm prune --prod` note named the wrong mechanism.** It described the peer surviving as a
  _residue_ of an incomplete prune. A second consumer whose Dockerfile never prunes — a clean
  `pnpm install --prod --frozen-lockfile` in a fresh runtime stage — measured the peer present anyway.
  In both images the peer was recorded in the lockfile and pnpm placed it in the store for a
  production-only install. The distinction matters because "we do a clean prod install, not a prune"
  reads like an exemption and is not one; it is what that consumer expected before measuring their
  own image.

  The note is now phrased as **two measurements rather than a law of pnpm** — whether a prod install
  always carries an optional peer, however the lockfile was produced, has not been tested here. The
  first version of this note over-generalized from the evidence, which is the same class of error as
  the two corrections it documents.

  The note now also says what is different **elsewhere**: under npm's or yarn's flat `node_modules` a
  pruned devDependency really is gone, so the warning must not be read as universal. And it records
  the probe that nearly produced the opposite conclusion — `require.resolve` from the library's
  app-visible path returns `MODULE_NOT_FOUND` while the lazy import still succeeds, because the
  library resolves from its real `.pnpm/` path. Verify by behaviour, not from a path the library
  never uses.

## [1.2.4] - 2026-08-14

### Documentation

- **The `1.2.3` notes below were amended after release: they were missing a `### Security` section.**
  The terminal-escaping hardening described there shipped **in 1.2.3** — `toSingleLineMessage` is in
  that bundle — but the release notes did not mention it, so a reader auditing the CHANGELOG for
  security-relevant changes would have missed it. Found by a consumer reading the bundle diff rather
  than the notes. The section was added to `[1.2.3]` where it belongs chronologically, and this entry
  exists so anyone who already read those notes learns they changed. No code moved; the amendment is
  the correction.

- **An optional peer dependency is NOT absent from a pruned production install.** Two consumers
  independently reasoned that because `pino-pretty` is a `devDependency`, `pnpm prune --prod` strips
  it and `PrettyDevDestination` therefore cannot run in production. That is false under pnpm, and one
  of them disproved it inside a real production image: `prune --prod` removes the **top-level link**
  while the package stays in the store, linked beside this library as the resolved optional peer, so
  the lazy `import('pino-pretty')` inside `onInit` resolves relative to the library's own directory
  and succeeds.

  The practical consequence is documented in the README and the destinations guideline: do not treat
  "it is a devDependency" as proof that a code path is unreachable in production. A `PrettyDevDestination`
  left registered in a production deployment will not crash and will not warn — it will render ANSI
  colour into a log pipeline that has silently failed to parse every line since the deploy.

### Tests

- **The rescue path now asserts the audit signal it was written to protect.** The end-to-end case for
  the total-init-failure fallback names `LOGGER_BOOTSTRAP_WARNING` — the signal that exists so a
  security review can see PII redaction was disabled — as its justification, then asserted
  `LOGGER_BOOTSTRAP_OK` instead. The guarantee was covered transitively (same path, and `warn` clears
  any filter `info` clears), but the test did not pin the promise it cited, so it could have been
  weakened without anyone noticing what was surrendered. A dedicated case now boots with
  `shouldDisableDefaultRedact: true` and asserts the warning survives the rescue, with its flag and
  level. Verified to fail when the rescuer election is moved after `announceBootstrap()`.

## [1.2.3] - 2026-08-14

### Security

- **Control characters in a destination failure report are escaped before reaching a terminal.**
  The `LOGGER_DESTINATION_INIT_FAILED` and `LOGGER_DESTINATION_WRITE_FAILED` lines are written
  straight to `process.stderr` and read by a human in a terminal, and `JSON.stringify` escapes C0 and
  nothing else — DEL, the C1 range (U+0085 NEL included), U+2028 and U+2029 survive verbatim, which is
  enough to drive a terminal or forge what looks like a separate log entry. The destination `name` is
  consumer-chosen and the failure text is frequently remote-derived, so both are attacker-influenced
  surfaces. `destination`, `err.type`, `err.message` and `msg` now pass through `toSingleLineMessage`,
  the same per-sink escaping the rest of the library applies.

- **A rejected value that throws while being coerced can no longer abort application bootstrap.**
  The failure reporter normalized the thrown value _outside_ its own guard, so `String(cause)` on a
  value with a throwing `toString`/`Symbol.toPrimitive` — or the `name`/`message` reads on an `Error`
  with hostile getters — escaped the reporter. It runs inside the registry catch that exists to keep a
  bad sink from mattering, so the escape aborted boot: the failure handler became a harder failure
  than the one it was handling. Coercion now happens inside the guard.

### Fixed

- **A destination that fails to initialize no longer silences the entire application.** Reported
  by a consumer while wiring pretty local output, and reproduced end to end: `destinations`
  **replaces** the default stdout sink, so `destinations: [new PrettyDevDestination()]` without the
  optional `pino-pretty` installed left the app booting, running, exiting `0` and writing **not one
  byte to stdout or stderr** — including the `LOGGER_DESTINATION_INIT_FAILED` entry that exists to
  explain exactly this, which was delivered into the dead sink. Not a crash and not a degraded
  mode: silence that looks like a quiet service.

  Four independently reasonable behaviours composed into it — `destinations` replacing rather than
  adding, the failure being reported through `this.logger`, the multistream being built from the
  full registered list (it is wired while NestJS builds the DI graph, before any `onInit` runs), and
  a failed sink dropping its writes. Three changes break the chain:

  - the init failure is written **directly to `process.stderr`**, matching what the shutdown path
    and the write path already do, and for the same reason — reporting a broken sink through the
    sink set is a feedback loop;
  - a destination whose `onInit` rejected is **excluded from the write fan-out**;
  - when **no** destination initializes, entries **fall back to raw NDJSON on stdout**, so a
    misconfiguration degrades visibly instead of going quiet. The fallback is elected before the
    bootstrap entries are announced, so `LOGGER_BOOTSTRAP_WARNING` — the signal that PII redaction
    was disabled — survives the failure it would otherwise have been lost to.

  The defect belonged to `destinations` as a general contract, not to `PrettyDevDestination`: any
  consumer-written sink that failed `onInit` as the only registered destination did the same thing.
  `pino-pretty` remains an optional peer and nothing was added to `dependencies`, which stays `{}`.

### Breaking

- **`isPretty` is removed from `BymaxLoggerModuleOptions`.** It has been `@deprecated` and **inert**
  — a `true` value never changed any output on its own. An option that does nothing is worse than
  an absent one, because it is a knob a consumer turns and then reasons from.

  **Migration:** delete the option. Nothing about your output changes, because nothing about your
  output depended on it. For pretty local logs, add `new PrettyDevDestination()` to `destinations`
  and install the optional `pino-pretty` peer — which is what the option's own documentation had
  been telling you to do.

  Type-level only: `applyDefaults` no longer emits the field, and no runtime behaviour is affected.

### Documentation

- **`destinations` documents that it REPLACES the default stdout sink**, rather than claiming to add
  "custom destinations beyond `DefaultStdoutDestination`". Replacement is the correct behaviour — a
  file-only or socket-only deployment must be able to turn stdout off — but the doc described the
  opposite, and it is the assumption that makes the failure above easy to arrive at.
- **`PrettyDevDestination` no longer implies it follows Pino's recommended transport form.** It runs
  `pino-pretty` as a main-thread transform, a documented pino-pretty API; Pino's own docs recommend
  `transport: { target: 'pino-pretty' }` in a worker, which is unreachable here because this library
  owns the Pino instance and fans out through `pino.multistream`.

## [1.2.2] - 2026-08-13

### Added

- **`EmittedServiceResource` and `EmittedDeploymentResource` are exported.** `LogEntry['service']`
  and `LogEntry['deployment']` have been typed by these interfaces since 1.2.1, but neither was
  reexported from `@bymax-one/nest-logger/shared`, so a consumer could hold `entry.service` and had
  no way to write its type — a function taking one had to inline the shape or reach for
  `LogEntry['service']`. Reported by a consumer adopting 1.2.1.
- **Every shared type is now reexported from the server subpath, not a subset.** `LogEntry` was
  already there while the types of its own properties were not, which is the same defect one level
  up. `ResolvedServiceMetadata` and `ReservedLogKey` join them for the same reason.
- **`LogEntry` declares `'event.name'`.** The field has been emitted since 1.2.1 and documented as
  part of the entry, but only the index signature covered it — so a consumer reading
  `entry['event.name']` got `unknown` and needed a cast. A documented field that cannot be read
  without a cast is not really published. The declaration describes the default key; a renamed
  `eventNameField` still arrives through the index signature.

Type-only change: `dist/*.mjs` and `dist/*.cjs` are byte-identical to 1.2.1, since `export type`
erases at compile time. Only the `.d.ts` files differ.

## [1.2.1] - 2026-08-13

### Security

- **A log message can no longer forge log lines in re-rendered output** (CodeQL
  `js/log-injection`, alert #61). Every message argument handed to Pino can carry caller- or
  user-provided text — a thrown value recorded off an HTTP request, a variadic NestJS line, a
  structured message — and while the NDJSON transport neutralizes an embedded LF or CR through
  JSON escaping (measured; it does NOT cover U+2028/U+2029 — see the entry below),
  `pino-pretty` — shipped here as `PrettyDevDestination` — and
  any destination that re-renders the parsed message print real newlines, where a break forges what
  looks like a separate entry (also measured: the forged line is indistinguishable from a genuine
  one). Line and paragraph separators (`\r`, `\n`, U+2028, U+2029) are now replaced with the
  literal `\n` sequence on **every** message sink: `error()` for both the `Error` and the string
  path, the structured `info`/`warn` calls, and the NestJS variadic bridge. Structured fields are
  untouched — `err.message` keeps the verbatim text — so no information is lost, only the
  human-readable `msg` is pinned to one line.
- **Terminal control characters can no longer drive the renderer either.** Pinning the line
  terminators is not enough on a terminal: `ESC E` is ANSI NEL (next line), `ESC [` opens a control
  sequence, and vertical tab, form feed and C1 NEL (U+0085) all move the cursor. Measured on the
  built bundle — the raw `ESC` byte reached the terminal through `pino-pretty` and forged a line
  exactly like a newline did. Every C0 control except TAB, plus DEL and the C1 range, is now
  rendered as its readable `\uXXXX` escape — one form for every character, four hex digits.
  Escaping the ESC byte is what disarms every sequence built on it, rather than chasing sequences
  one by one.
- **This also protects the raw NDJSON line, not only re-rendering destinations.** JSON escaping
  covers C0 and nothing more: `JSON.stringify` and Pino's serializer emit DEL, the C1 range
  (U+0085 NEL among them), U+2028 and U+2029 **verbatim** — measured on the emitted bytes. A human
  reading raw NDJSON in a terminal was therefore exposed to the same cursor movement as a
  `pino-pretty` reader. Both paths are now covered. The boundary is unchanged: structured values
  are data and are not rewritten, so a control character placed in a metadata field still reaches
  the terminal — only `msg` and the stack carry the guarantee.
- **The scrubbed stack is escaped too.** `pino-pretty` prints `err.stack` RAW rather than as a JSON
  string, and a stack's first line repeats the error message — so escaping only `msg` left the
  identical attack working through `err.stack` and `exception.stacktrace`. Control characters in
  the stack are now escaped; its newlines are preserved, because a stack is legitimately
  multi-line.

P1 of the observability audit ([`docs/observability_audit.md`](./docs/observability_audit.md)):
stable OpenTelemetry resource identity, robust trace correlation, semconv-aligned error fields and
machine-readable event names. Every convention adopted here was verified **Stable** against
Semantic Conventions **v1.44.0** on 2026-08-13; nothing Development or Experimental is emitted by
default, and no runtime dependency was added.

Design rationale is in [ADR 0001](./docs/adr/0001-resource-identity-and-otel-correlation.md); the
complete field inventory is in
[`docs/semantic-convention-mapping.md`](./docs/semantic-convention-mapping.md).

### Fixed

- **The HTTP terminal entry is emitted in the live async context when one exists.** The `'close'`
  listener used `AsyncResource.bind` alone, which captures the context at REGISTRATION time — so
  when instrumentation opened a span downstream of the middleware, the terminal entry was
  attributed to the wrong span, silently, because a plausible trace id was still present. Measured
  (and confirmed independently against a real OTel ContextManager): the live read covers the
  normal path, the bound context covers the aborted path, and neither alone covers both. The
  listener now reads live-first with the bound context as fallback; the ALS store doubles as the
  liveness probe.
- **A thrown non-object no longer spreads into the `err` object.** The serializer's own-property
  copy ran on any value, and `Object.entries` on a thrown STRING spreads its characters as indexed
  keys — a record carried `err: {"0":"t","1":"h",…}` beside the `UnknownError` envelope; a thrown
  array spread its elements the same way. Own properties are now copied only off a plain
  non-array object.
- **Trace correlation no longer switches off because of the working directory.** `@opentelemetry/api`
  was resolved from `process.cwd()` alone, so a Docker `WORKDIR` that is not the app root, a
  pnpm/Yarn workspace with hoisted `node_modules`, a monorepo launched from the repository root or a
  serverless bundle silently disabled ALL trace correlation. Measured with `cwd = /`: the old anchor
  fails to resolve, the new one succeeds. Resolution is now anchored at the library's own module
  path, falling back to the working directory.
- **`err.type` is no longer `"Object"` for a typed exception.** `pino.stdSerializers.err` derives
  the type from the value's CONSTRUCTOR, so an error already normalized into a plain object — which
  is exactly what `HttpExceptionFilter` produces — was reported as `Object`. The fix is
  architectural: nothing pre-serializes any more and the `err` serializer reads the real type. A
  second layer of the same defect is fixed too — `sanitizeError` only accepted `instanceof Error`,
  so the same plain object came out as `UnknownError`.
- **`Error.cause` chains reach the log.** `sanitizeError` computed the chain and the service
  discarded it, so modern JavaScript error chaining was invisible. `AggregateError` members are
  carried as `err.errors`. Both are depth- and width-bounded, circular-safe, and redacted.

### Added

- **Stable resource identity.** `service.namespace`, `service.instanceId` and `service.environment`
  options, emitted as `service.namespace`, `service.instance.id` and `deployment.environment.name`.
  Resolution precedence is deterministic: explicit options → `OTEL_SERVICE_NAME` →
  `OTEL_RESOURCE_ATTRIBUTES` → `NODE_ENV`. The order of the two OTel variables is required by the
  specification, so the logger and the SDK reading the same environment agree by construction.
  `service.instance.id` is **never generated** — a UUID minted here would be the logger's rather
  than the OTel Resource's, and would change on every restart while looking authoritative.
- **`resourceFormat: 'nested' | 'flat'`** (default `'nested'`). `'flat'` emits the dotted attribute
  names verbatim, which a collector maps onto resource attributes directly.
- **`errorFormat: 'pino' | 'semconv' | 'both'`** (default `'pino'`). Adds the Stable
  `exception.type` / `exception.message` / `exception.stacktrace` and a low-cardinality
  `error.type`. `'both'` is the migration path; `'semconv'` replaces the legacy `err` object and is
  an explicit choice, never a default.
- **`eventNameField`** (default `'event.name'`). Derives an OTel-conforming event name from
  `logKey` — `PAYMENT_FAILED` → `payment.failed` — following the naming rules. `logKey` is never
  renamed or removed. `false` disables it.
- **`LOGGER_BOOTSTRAP_WARNING` for an unavailable OTel API.** When trace injection is enabled and
  `@opentelemetry/api` cannot be resolved, one warning naming `OTEL_API_UNAVAILABLE` is emitted at
  boot. A missing `traceId` used to be indistinguishable from "no active span".
- **`ResolvedServiceMetadata`** exported from `@bymax-one/nest-logger/shared` — the identity after
  precedence, and the contract a future `@bymax-one/nest-observability` consumes.

### Changed

- An error's own enumerable properties (`code`, `statusCode`, domain fields) are still carried onto
  the serialized `err`, as Pino's standard serializer did — with the fields the serializer derives
  itself excluded, so a plain error-like object no longer emits `name` beside the `type` derived
  from it.
- `deployment.environment.name` is emitted from `NODE_ENV` when nothing else supplies it, so most
  applications gain the attribute without configuration. The **deprecated** `deployment.environment`
  spelling is never emitted.

### Performance

Measured on the same machine as the 1.2.0 figures, shipped configuration:

| Path                                        |           1.2.0 |             P1 | Delta |
| ------------------------------------------- | --------------: | -------------: | ----: |
| Shipped config throughput                   | ~278,000 logs/s | 263,768 logs/s |   −5% |
| Retention vs. bare service (budget ≥ 0.20×) |          0.349× |         0.323× |   −7% |

The cost is almost entirely `event.name` derivation: 949,560 vs 1,089,561 ops/sec on the info path
(~13% there, ~7% of the full path). Resource identity costs ~2%, because it is resolved once and
precomputed into Pino's `base`. `errorFormat: 'semconv'` is **faster** than the legacy shape
(330,289 vs 245,463 ops/sec) since it emits flat strings instead of walking a cause chain. Set
`eventNameField: false` to pay none of it.

### Not adopted

- **`@opentelemetry/api-logs`** — still `0.221.0`. A 0.x package will not become a dependency of a
  library that ships `"dependencies": {}`.
- **`event.name` as an OTLP attribute** — the attribute is Deprecated; the value belongs in the
  LogRecord `EventName` field, and the emitted key is the JSON carrier for that mapping.
- **`deployment.id` / `.name` / `.status`** — Development stability.

## [1.2.0] - 2026-08-13

Remediation of the P0 findings from the observability audit
([`docs/observability_audit.md`](./docs/observability_audit.md)): a credential leak in the
default redaction set, a correlation field silently dropped from every structured entry, a
published type that never matched the runtime, and reserved log keys that were documented as
signals but never written. The redaction engine was replaced in the process, which made the
shipped logging path **~50× faster**.

A second pass moved the HTTP access log from an interceptor to middleware, because an interceptor
cannot see a request a guard rejected: 401, 403, 429 and 404 produced no log line at all.

### Security

- **Guard rejections and unmatched routes are logged.** NestJS runs
  middleware → guards → interceptors → handler, so the interceptor-based access log never observed
  a request rejected by a guard or one that matched no route. Measured against a real backend over
  20 minutes of traffic: lines existed for 200/201/400, and **zero** for 401 — brute force,
  credential stuffing and route enumeration were invisible, and invisible without a `requestId` to
  correlate them by. `HttpAccessLogMiddleware` now records the access log before guards run, so
  every request produces `HTTP_REQUEST_START` and a terminal entry carrying `ip`, `userAgent` and
  the correlation context.
- **The correlation scope no longer skips the prefixed root route.** `applyRequestIdMiddleware`
  defaulted to the route pattern `'*'`, and under NestJS 11 (Express 5 / path-to-regexp v8) a
  wildcard is a named parameter with segment-count semantics. Measured: both `'*'` and `'{*splat}'`
  stop matching once the app calls `setGlobalPrefix`, so `GET /api` silently had no correlation
  scope and, with the change above, no access log either. The default is now `'/'`, which MOUNTS at
  the root rather than matching a pattern. The failure mode was absence — no error, just a request
  that never appeared.

### Fixed

- **An aborted request is no longer logged as a success.** Destroying the socket does not cancel
  the handler: it runs to completion, writes to a dead connection, the observable completes, and
  the interceptor reported the `200` it intended. Delivery is now reported on its own axis —
  `HTTP_REQUEST_ABORTED`, emitted from the response's `'close'` event when `writableFinished` is
  false — while the status stays whatever the server produced. Inventing one was rejected: nginx's
  `499` is not an HTTP status (IANA leaves 452–499 unassigned), so recording it would assert a code
  the protocol has no name for and break any consumer grouping by class. The limit is stated in the
  README: a fast handler whose client hangs up after the bytes were flushed is still reported as
  the success it was, because the server cannot know whether the peer read them.

### Breaking

- **`HttpAccessLogMiddleware` must be wired for the new coverage.** It is registered by
  `applyRequestIdMiddleware(consumer)`, which most consumers already call — no code change needed
  for them. A consumer who never wired that helper keeps the previous interceptor-based behaviour
  (including its blind spot) rather than losing HTTP logs. **Migration:** call
  `applyRequestIdMiddleware(consumer)` in your module's `configure()` hook.
- **The default middleware route changed from `'*'` to `'/'`.** A consumer passing an explicit
  route is unaffected. One relying on the default now also gets the prefixed root route, which is
  the fix. **Migration:** none; if you deliberately excluded the root, pass an explicit route.
- **`LoggableResponse` gained `writableFinished` and `on('close', …)`.** An Express response
  satisfies both already. **Migration:** only a consumer who hand-implements the interface — for a
  test double, say — needs to add them.
- **`HTTP_REQUEST_START` no longer carries `userId`.** The entry is now emitted before guards run,
  which is the whole point of the change — and authentication runs in a guard, so at that moment
  there is no principal to read. The previous interceptor-based START ran after guards and did
  include it. The acting user is still logged: it is read at the terminal entry
  (`HTTP_REQUEST_SUCCESS` / `_REDIRECT` / `_CLIENT_ERROR` / `_SERVER_ERROR` / `_ABORTED`), where
  the guard has populated it. **Migration:** query the terminal entry for `userId`, not START. A
  dashboard joining on START's `userId` should join on `requestId` instead, which both entries
  carry.
- **The logged URL now includes the app's global prefix.** The middleware is mounted, and a mounted
  middleware sees `url` relative to its mount point, so the entry is built from `originalUrl`.
  Under `setGlobalPrefix('api')` a request for `/api/users/7` used to be logged by the interceptor
  as `/api/users/:id`; that is preserved. **Migration:** none — this keeps the previous value. An
  `excludePaths` pattern is likewise matched against the full path, as before.
- **New reserved log key `HTTP_REQUEST_ABORTED`.** A consumer asserting an exhaustive list of
  `RESERVED_LOG_KEYS` must add it. **Migration:** add the key to the assertion.

### Security

- **Credential-bearing HTTP headers are redacted by name.** `authorization`, `cookie`,
  `set-cookie`, `x-api-key` and `x-auth-token` were covered ONLY by the absolute paths
  `req.headers.*` / `res.headers.*`. A headers bag logged under any other key — for example
  `logger.info(key, msg, userId, { headers: req.headers })` — wrote the bearer token in clear.
  They are now first-class field names, caught wherever they appear.
- **The four-level nesting cap is gone, and what replaces it fails closed.** The previous wildcard
  expansion reached `*.*.*.*.field` and anything deeper was emitted in clear. The walk now reaches
  100 levels, and past that a CONTAINER is DROPPED rather than passed through — a traversal ceiling
  exists only so a pathological self-similar structure cannot exhaust the call stack, and it can
  never become a leak the way the old one was. A primitive at the boundary is still emitted, and
  that is not a gap: its key was matched by the parent at level 100, the last container walked.
- **Prototype-polluting metadata keys are dropped instead of silently swapping the copy.** A log
  call's `metadata` was copied with `Reflect.set`, which does NOT create an own property for
  `__proto__` — the write walks the prototype chain, finds `Object.prototype`'s inherited setter
  and invokes it. An own `__proto__` (what `JSON.parse` of an untrusted body produces) therefore
  vanished from the entry AND swapped the copy's prototype for the caller's value. `__proto__`,
  `constructor` and `prototype` are now dropped, from the same constant the ALS context path
  already enforced, so the two guards cannot drift. `Object.prototype` itself was never reachable,
  which is what kept this a correctness bug rather than a pollution vulnerability.
- **An accessor `toJSON` can no longer smuggle a value through the binary fast path.** That path
  hands back the ORIGINAL reference, and `JSON.stringify` reads `toJSON` again from it — so a
  GETTER returning `Buffer.prototype.toJSON` to the walk took the fast path, and the stringifier
  then read a factory synthesizing `{ password }`, in clear, past both hooks. Identity proves
  nothing about the next read unless the property is a data property, so an accessor no longer
  selects any path that returns a caller-controlled reference. `toJSON` is now resolved along the
  prototype chain exactly ONCE per value, where the walk used to read it twice.
- **A `toJSON` chain can no longer exhaust the stack.** Following the method's output did not
  advance the depth counter, so a chain where each `toJSON()` returns a fresh object carrying
  another one recursed forever — nothing repeats, so the ancestor set never matched, and the
  ceiling was never reached. The root catch contained it as the fail-closed envelope rather than a
  crash, but it cost the whole record; the ceiling costs only the pathological value.
- **A `toJSON` can no longer rename a field around the matcher.** Only the method's OUTPUT was
  inspected, so `{ password, toJSON: () => ({ value: this.password }) }` emitted the secret under
  `value` — a name nobody declared sensitive. When the SOURCE carries a sensitive own key the
  method is no longer trusted and the whole value is censored. This over-redacts an object that
  holds a sensitive key AND correctly omits it, deliberately: the alternative — invoking `toJSON`
  against a sanitized copy — throws on every method that reads an internal slot instead of an own
  property, which is `Date`, `Decimal` and Luxon.
- **A terminal array index in `redactPaths` no longer covers nothing.** `tokens[0]` fed the leaf
  `0` to the walk, which compares NAMES and never array positions — so the element stayed raw
  through the size-bounded `_preview`, while any object key literally named `0` was censored
  instead. An unquoted numeric segment is now read as an index and skipped like a wildcard, so
  `tokens[0]` covers `tokens`: broader than the path, in the safe direction. The quoted form
  `["0"]` stays a name.
- **Base bindings are redacted.** `service` is consumer-supplied and `applyDefaults` keeps whatever
  it was handed, so a `{ name, version, apiKey }` reached the sink in clear once base stopped going
  through the path expansion that had covered it via `*.*.apiKey`. Redacted at
  `formatters.bindings`, which runs once at logger construction — no per-entry cost — and which
  preserves a consumer's extra non-sensitive metadata rather than trimming base to the two declared
  fields.
- **Child-logger bindings are redacted.** `PinoLoggerService.child(bindings)` accepts any record,
  and Pino pre-serializes child bindings into the instance's `chindings` fragment before any
  formatter runs — so no factory hook can reach them. `logger.child({ password })` stamped the
  value in clear on every entry that child emitted. Redaction is applied in `child()` itself.
- **An `Error` is redacted wherever it is logged, not only under a key with a serializer.** The
  walk skipped `Error` instances to preserve the instance Pino's `err` serializer keys off, and
  the compensating serializer hook only fires for keys that actually have one — so
  `{ failure: err }` carrying an `apiKey` reached the sink in clear. Errors are now cloned through
  their prototype and descriptors, which censors the enumerable properties while keeping
  `instanceof`, `message` and `stack` intact.
- **Sensitive field names are matched case-insensitively.** HTTP header names are
  case-insensitive by spec, and only INBOUND Node headers arrive lower-cased — a hand-built or
  outbound bag carrying `Authorization`, `Cookie` or `X-API-Key` was left in clear while the
  documentation claimed header coverage. Matching now lower-cases the key, which also covers
  `Password` / `Email` and errs toward redacting.
- **An array with a custom `toJSON()` is redacted.** `JSON.stringify` gives the method precedence
  over array serialization, so an array whose `toJSON()` synthesized a secret was walked as an
  ordinary array — finding nothing in its elements — and then emitted the secret. The `toJSON`
  branch now runs before the array branch.
- **A secret synthesized by `toJSON()` is redacted.** A value with `toJSON` decides its own
  serialized form, so the walk cannot inspect its own properties — but skipping it let
  `{ toJSON: () => ({ accessToken }) }` emit the token untouched. The walk now redacts the
  method's output, substituting it only when something was actually censored so a clean `Date` or
  `Decimal` is still passed through by reference.
- **Binary values are fast-pathed by IDENTITY, not by shape.** `ArrayBuffer.isView` was too wide:
  it also matched extended views, and three shapes went straight through both hooks — an own
  `toJSON` synthesizing a payload, and an enumerable property on a `Uint8Array` or `DataView`,
  neither of which has a `toJSON` to hide it. Narrowing it to "a view with no OWN `toJSON`" was
  still too wide, because a SUBCLASS can define one on its own prototype. The check is now an
  identity comparison against `Buffer.prototype.toJSON` itself, the one function known to produce a
  `{ type, data }` output that cannot carry a caller's key — which keeps a real binary payload from
  being recursed over byte by byte, and inspects everything else.
- **Arrays are indexed numerically rather than iterated.** `for...of` runs the array's
  `Symbol.iterator`, which a caller can override, while `JSON.stringify` reads `length` and
  numeric indices. An iterator that never returned `done` hung the log call — a loop that does not
  end cannot be caught by the never-throw guard — and one yielding values unrelated to the indices
  made the walk inspect something the array does not hold. Reading the way the serializer reads
  also makes holes render identically to the native output.
- **A callable carrying `toJSON` is inspected.** `JSON.stringify` applies a callable `toJSON` to a
  FUNCTION object too — the spec runs that step BEFORE the "callable serializes to undefined" rule
  — so `Object.assign(() => {}, { toJSON: () => ({ accessToken }) })` emitted its payload with
  nothing having inspected it. An ordinary function is still handed back untouched, so it keeps
  being omitted from the output rather than becoming `{}`.
- **The root of a log record never honours `toJSON`.** Pino ITERATES that object rather than
  serializing it, so honouring the method replaced the whole record with its return value:
  `logger.info(key, msg, userId, { toJSON: () => 'x' })` emitted `{"0":"x"}` and lost `logKey`,
  `userId` and every other field. Nested values and serializer outputs do reach `JSON.stringify`
  and keep it. The same applies to `child()` bindings, which Pino also iterates.
- **An object that reports no keys is snapshot, not passed through.** The empty-key fast path
  returned the original reference, which a Proxy exploits: answer `[]` to the walk's
  `Object.keys`, then expose an enumerable secret when Pino serializes the reference.
- **A censor that cannot be written fails closed.** `Reflect.defineProperty` reports failure by
  returning `false` rather than throwing, so an `Error` carrying a non-configurable enumerable
  secret kept its raw value while the redaction silently no-opped. A failed write is now a
  traversal failure.
- **A stateful `toJSON()` or getter cannot differ between inspection and serialization.** The walk
  probed `toJSON()` once and, when the result was clean, returned the original object — leaving
  `JSON.stringify` to call the method a second time (with the property key, which the probe does
  not pass). The inspected result is now what gets serialized, and the same applies to accessors.
- **Hostile metadata and hostile errors no longer crash the caller.** The never-throw guarantee
  now starts at the FIRST read of caller-controlled data: `Object.keys` fires a Proxy's `ownKeys`
  trap and `Reflect.get` fires a getter, both before anything reached the redaction pipeline, so
  `logger.info(key, msg, undefined, hostileMetadata)` threw outright. Unreadable metadata is
  dropped whole and marked with the redaction-failure envelope while the entry keeps its real
  `logKey`, message and correlation ids. The same guard covers the error path — `name`, `message`
  and `stack` are ordinary properties a caller can redefine as throwing accessors, and `message`
  is read outside the serializer.
- **A record whose getter throws is dropped WHOLE, not up to the failing property.** The mixin
  merge used `Object.assign` on the mixin's own object, which copies key by key — so everything
  read before the hostile getter was already written into it, and the failure path emitted that
  prefix while claiming to drop the record. Merging into a disposable target keeps the partial
  writes in the value that is discarded.
- **A throwing getter no longer crashes the log call.** Pino merges the mixin result with the
  caller's object before `formatters.log` runs, and the default strategy's `Object.assign` invokes
  every own getter — so a hostile getter threw before the redactor's fail-closed envelope could
  apply. The factory now owns the merge, and the never-throw guarantee holds through the real
  pipeline.
- **Bootstrap entries are emitted after destination initialization.** They were written from an
  eagerly instantiated provider factory, which runs before `DestinationRegistry.onModuleInit()` —
  so a sink that only accepts writes once its own `onInit()` has run could drop them, including
  `LOGGER_BOOTSTRAP_WARNING`. They now come from the registry that owns that initialization, which
  makes the ordering structural. Note for test authors: `Test.createTestingModule().compile()`
  builds the graph, `init()` runs the lifecycle hooks — the bootstrap entries appear after `init()`.
- **`LOGGER_BOOTSTRAP_WARNING` is emitted when `shouldDisableDefaultRedact` is on.** The README
  has always described this entry as the audit trail proving when PII protection was
  intentionally reduced. It was never written, so a deployment running without redaction was
  indistinguishable from a protected one.

### Changed

- **Default redaction is now a single name-based recursive walk** instead of 140 compiled
  `fast-redact` paths. A value is censored when its key name is in `REDACT_COMMON_FIELDS`, at any
  depth, in one snapshotting traversal that mutates nothing of the caller's and reads every value
  exactly once.
  Circular references collapse to `[Circular]`; a record that cannot be walked
  degrades to a marked, data-free envelope rather than being emitted unredacted.

  Measured on the full production path (`forRoot({ service })`, no other option set):
  **9,311 → ~274,000 logs/s**, ~107 µs → ~3.6 µs per entry. Every value is read exactly once and
  pinned into a fresh structure, so what reaches the sink is guaranteed to be what was inspected —
  an earlier copy-on-write draft returned clean subtrees by reference and let `JSON.stringify`
  re-evaluate their accessors, which a stateful getter can answer differently.

- **`redactPaths` is unchanged** — consumer paths are still `fast-redact` paths, applied on top of
  the default coverage. `fast-redact` is now configured only when there are consumer paths to
  apply.
- **Bundle-size budget raised** 13.5 → 16.0 KiB brotli for the server subpath, and the benchmark's
  throughput floor raised 0.004 → 0.20; the old floor was calibrated to the wildcard engine and
  could no longer fail on anything short of a 100× regression.

### Added

- **`redactStrategy: 'names' | 'paths'`** (default `'names'`). `'paths'` restores the pre-1.2
  engine for a consumer depending on exact `fast-redact` path semantics — with its four-level
  ceiling and its cost. Expect it to be removed in a future major.
- **`PINO_LEVEL_NUMBERS` / `PINO_LEVEL_NAMES` are exported** from the server subpath, so a
  destination writing a numeric level column can convert the string label without hard-coding the
  mapping.
- **`RESERVED_LOG_KEYS.LOGGER_REDACTION_FAILED`** — the marker on the envelope substituted for a
  record whose traversal threw.
- **`RESERVED_LOG_KEYS_NOT_EMITTED`** — the keys that are reserved but intentionally never
  written, each with its reason. A unit test now asserts that every other declared key has a
  writer in production source, so a key can no longer be declared, documented as a signal, and
  silently never emitted.

### Fixed

- **AsyncLocalStorage context reaches structured entries.** `emitStructured` / `errorStructured` /
  the NestJS-variadic path wrote `userId` and `context` as own properties even when they were
  `undefined`, and Pino's default `mixinMergeStrategy` (`Object.assign(mixinResult, mergeObject)`)
  let that `undefined` overwrite the value the trace mixin had just read from the ALS store. The
  key then vanished during serialization, so `logContext.set('userId', …)` — the documented way to
  attach the authenticated user once per request — never reached a log unless every call site
  repeated it. `requestId` and `tenantId` only ever survived because those names are not written
  by this class. Precedence is now explicit argument > ALS store > field absent.
- **A caller's `metadata` can never occupy `logKey`, `userId` or `context`.** The invariant was
  previously enforced by overwriting those fields after the spread — the same unconditional write
  that clobbered the ALS context. Now that they are written only when defined, the owned names are
  stripped from `metadata` on the way in, so a metadata bag cannot forge the acting user that the
  mixin read from the authenticated request scope.
- **`RESERVED_LOG_KEYS_NOT_EMITTED` is exported** from both subpaths, so the `{@link}` in
  `RESERVED_LOG_KEYS`'s documentation resolves in the published declarations.
- **`LOGGER_SHUTDOWN_OK` is emitted** at the start of `onApplicationShutdown`, before the
  destinations are torn down, with an event-loop barrier so an async sink's write is not raced by
  its own teardown (the authoritative contract remains `ILogDestination.onShutdown`, which MUST
  flush pending writes). It is the bookend to `LOGGER_BOOTSTRAP_OK`: its absence in a log
  stream is how an operator tells a graceful shutdown from a killed process.
- **A consumer path's leaf name reaches the walk, so it cannot leak through a truncation preview.**
  Consumer `redactPaths` are applied by Pino's stringifier, which runs AFTER the per-field size
  bound — so a field covered only by a path was still raw when the 200-character `_preview` was
  built. The leaf name is now matched by the walk as well, which closes that and covers the same
  name on every other surface the walk reaches. Deliberately broader than the path itself:
  `redactPaths: ['user.ssn']` censors `ssn` wherever it appears.
- **An oversized field's truncation `_preview` is redacted.** Redaction now runs before the size
  bound, so the 200-character preview of a truncated value carries `[REDACTED]` instead of the
  head of a secret.

### Documentation

- **`README.md` API reference corrected.** The table described `warn` / `debug` / `error` / `fatal`
  as structured methods taking a log key — they are the NestJS variadic bridge — documented a
  `fatalStructured` that does not exist, labelled the structured API's third parameter `context`
  when it is `userId`, and described `@LogContext` as a method decorator that opens a
  `logContext.run()` scope when it is a class decorator that only records metadata.
- **The Loki and Prisma destination examples now run.** The Loki example called
  `BigInt(entry.time)` on an ISO 8601 string, which throws; the Prisma example wrote the string
  level label into a numeric column. Both conversions are now correct and are exercised by
  `test/e2e/log-entry-contract.e2e-spec.ts`.
- **The architecture diagram no longer inverts the pipeline** — `RequestIdMiddleware` runs before
  `HttpLoggingInterceptor`, which is why the interceptor's entries carry a `requestId` at all.

### Breaking

- **`LogEntry.level` is `LogLevel` (a string) and `LogEntry.time` is `string`.** They were declared
  `number` and `string | number`; the runtime has always emitted the Pino string label and an ISO
  8601 string. This is a **type-level** break only — code relying on the old declaration was
  already failing at runtime — but it can newly fail to compile. Convert with the now-exported
  `PINO_LEVEL_NUMBERS` and `Date.parse`.

  Shipped as a minor rather than a major deliberately: the library has no consumers yet, and
  SemVer's major exists to protect the consumers a break would reach. Breaks are documented here
  under this heading with their migration path, which is what carries the signal while the version
  number does not.

## [1.1.0] - 2026-08-11

Coordinated ecosystem release aligning every `@bymax-one/*` package after the ioredis 6 /
bullmq 6 migration. This is a version-alignment-only release: the published `dist/` is
identical to `1.0.8`, and nothing changed but the version number.

### Changed

- No changes since `1.0.8`; version advanced to keep the `@bymax-one/*` line aligned.

## [1.0.8] - 2026-08-10

Remediation of a local audit's redaction, attribution and correlation-id findings. The public
API is unchanged; the fixes are in the default redact set, the acting-user resolution, the
correlation-id validation and the docs.

### Fixed

- **Root-level metadata is redacted.** The default redact set now lists each sensitive field at
  depth 0 as well as depths 1–4, so a value spread into a log record's own root — as
  `emitStructured` does with caller metadata — is scrubbed. The depth-1-and-deeper wildcards never
  reached the root, so a field named `password` passed as metadata was written in clear.
- **Acting-user attribution reads the JWT subject first.** The HTTP logging interceptor and the
  exception filter now resolve the acting user as `sub ?? id`, so a JWT principal (every
  `@bymax-one/nest-auth` token) is attributed to its subject rather than an ORM `id` when a
  principal carries both.
- **Inbound correlation and tenant ids are confined to an id-safe charset.** The inbound
  `x-request-id` and tenant-id header values are now accepted only when they are drawn from an
  id-safe character set and fit the length bound; anything else (control bytes, whitespace,
  markup characters) is rejected. A rejected request id is replaced by a generated one (when
  `shouldGenerateRequestId` is on) and a rejected tenant id is omitted. The request id is echoed
  on the `x-request-id` response header and both ids are stored in the log context, so this keeps
  a client from planting a control byte or markup fragment in the logs and the header of every
  request it makes.

### Documentation

- The advertised default redact-path count is corrected from 113 to **140** (27 fields across
  depths 0–4, plus 5 absolute header paths) across the README and the technical specification.
- The correlation-id charset comment now describes what the middleware actually does — echo
  `x-request-id` and store `requestId` in the log context — instead of a non-existent
  error-envelope `correlationId` field.

## [1.0.7] - 2026-08-07

**Documentation and tooling.** `dist/` differs from `1.0.6` only in the text of the comments
described below; no runtime code changed.

### Changed

- **Equivalent mutants are documented in the source instead of only in the report, and the
  rule against that was retired on a measurement.** The plan forbade inline
  `// Stryker disable` comments on the ground that they would push the server subpath past
  its 13.5 kB brotli budget. Measured: seven directives took the bundle from **12.84 to
  12.94 kB** — **+0.10 kB** against 0.66 kB of headroom, because brotli compresses their
  repeated prefixes almost for free. The assumed cost was roughly ten times the real one, and
  no budget changed.

  With the ten survivors now carrying their reason inline, the measured score moves from
  **97.42%** to **100%** — no test and no production logic changed; Stryker excludes an
  ignored mutant from the denominator instead of counting it as one the suite failed to kill.

- **One suppression is recorded as what it is, not as an equivalent.** `otel-detector.ts:40`
  is killed by the suite — applying the mutation by hand turns the suite red — but Stryker
  fails to attribute the killing test to it under `perTest` coverage analysis. Its directive
  says exactly that. Calling it equivalent to reach a rounder number would have been false.

- Two reasons were corrected after review. `decodeStrings: false` claimed equivalence "for
  every input"; with `true`, Node encodes the string using the write's encoding and this
  stream decodes with `toString('utf-8')`, so a `write(chunk, 'latin1')` would change
  non-ASCII bytes. Nothing writes here but Pino, which emits UTF-8 NDJSON at the default
  encoding, and the reason now says so and names where it stops being true. The
  `{ strict: false }` reason argued from a missing provider; it now gives the actual
  mechanism — `NestApplicationContext.get` branches on `!(options && options.strict)`, so the
  mutant's `{}` leaves `strict` undefined, which is falsy, and takes the same non-strict
  lookup.

### Added

- `check:mutants` gate (`scripts/check-mutation-directives.mjs`) — validates every
  `// Stryker` comment against the parser's own regular expression, rejecting a reason written
  after `--` instead of a colon, a reason wrapped onto a second comment line, a stray comma in
  the mutator list, and a mutator name Stryker does not know, which matches nothing and so
  silences nothing. Wired into CI and `prepublishOnly`.

### Fixed

- The `[Unreleased]` compare link still pointed at `v1.0.5` after `1.0.6` shipped.

## [1.0.6] - 2026-08-06

**Tests and documentation only.** `dist/` is byte-identical to `1.0.5`.

An earlier revision of this branch added inline `// Stryker disable` comments and reported a
99.73% score off the back of them. That is against this package's own plan, which forbids them
because they ship in the unminified bundle and eat the server subpath's brotli budget. They are
gone; the score is the measured 97.42% with the equivalents documented instead.

### Tests

- `detectOtelTraceApi` resolves `@opentelemetry/api`, and the specifier was pinned by nothing —
  the spec mocks `createRequire`, so the resolver ignored what it was handed. Renaming the module
  would have kept the suite green while every deployment silently lost trace correlation, because
  a failed resolve is swallowed by design.
- `useNestLogger` gained a feature-module case, the shape where the provider sits outside the host
  module's own injector.

## [1.0.5] - 2026-07-30

### Security

- **Peer floors raised to exclude known-vulnerable NestJS versions.** `@nestjs/common ^11.0.0`
  admitted 11.0.0–11.0.15, carrying [GHSA-cj7v-w2c7-cp7c](https://github.com/advisories/GHSA-cj7v-w2c7-cp7c)
  (remote code execution via the `Content-Type` header, patched in 11.0.16), and
  `@nestjs/core ^11.0.0` admitted everything up to 11.1.17, carrying
  [GHSA-36xv-jgw5-4q75](https://github.com/advisories/GHSA-36xv-jgw5-4q75) (patched in 11.1.18).

  A peer range states which versions this library supports. A floor below a published
  advisory told a consumer a vulnerable install was supported, and nothing in their
  tooling contradicted it — the install resolved cleanly and silently. Floors are now
  `^11.0.16` and `^11.1.18`.

  Shipped as a patch, which is where a security fix belongs; a minor would reach the
  same installs anyway, since `^1.0.4` accepts `1.1.0` as readily as `1.0.5`. No
  runtime behaviour changed.

### Fixed

- **The custom-destination examples did not compile against `ILogDestination`.**
  The published interface takes a serialized line:

  ```ts
  write(payload: string): void | Promise<void>   // newline-terminated JSON, UTF-8
  ```

  All three examples in the README — `LokiDestination`, `PrismaLogDestination`,
  `RollingFileDestination` — and the API reference table declared
  `write(entry: LogEntry): void`, so anyone following the README to build a
  destination got:

  ```
  TS2416: Property 'write' in type 'LokiDestination' is not assignable to the
          same property in base type 'ILogDestination'.
  ```

  `ILogDestination` is this library's extension point, so the documentation was
  teaching the wrong shape for the one thing consumers are meant to implement.
  `RollingFileDestination` compounded it by re-serializing a payload that already
  **is** newline-terminated JSON — anyone casting past the type error would have
  written double-encoded lines to disk.

  Each example now does what its own job requires rather than all three doing the
  same thing: Loki buffers the line verbatim, Prisma parses because it stores
  individual columns, rolling-file writes it through untouched.

- **The request-id middleware typed `req` as the global DOM `Request`**, whose
  `headers` is a `Headers` instance and cannot be indexed (`TS7052`). `1.0.4`
  introduced `LoggableRequest` and `LoggableResponse` for exactly this and exports
  them; the README never adopted them. It does now, and narrows the
  `string | string[]` a repeated header produces.

### Added

- **`pnpm check:published`** — verifies that the README's links resolve, that its
  TypeScript snippets and the type tests compile against the built package, and
  that every `v*.*.*` tag has a `## [x.y.z]` CHANGELOG section. It resolves the
  package through its `exports` map into `dist/`, which `test:types` cannot do:
  that one maps the package to `./src` through tsconfig `paths` and so never
  compiles what the README claims. Both defects above were found by it.

  Runs in CI, in `release.yml`, and inside `prepublishOnly`.

## [1.0.4] - 2026-07-29

### Fixed

- **The published declarations no longer depend on Express's types.** The HTTP
  logging interceptor, the exception filter and the request-id middleware typed
  their signatures with `Request` / `Response` / `NextFunction` from `express`,
  so `dist/server/index.d.ts` imported from `express` and a consumer compiling
  with `skipLibCheck: false` and no express types installed hit
  `error TS2307: Cannot find module 'express'`. Present since 1.0.0; the imports
  were `import type` only, so runtime was never affected and no express code was
  ever bundled.

  They are now typed by structural contracts declaring exactly the members this
  package reads — `LoggableRequest` (`headers`, `method`, `url`, `ip`,
  `user?.id`), `LoggableResponse` (`statusCode`, `setHeader`, `status().json()`)
  and `NextHandler`. The emitted declarations import only `@nestjs/common`,
  `pino` and `rxjs`, all declared peers.

  **Not a breaking change:** an Express request and response satisfy the
  contracts structurally, so existing call sites keep compiling with no cast —
  the parameter types only widen what is accepted. The internal
  `RequestWithUser` alias is gone, replaced by `LoggableRequest`; it was never
  exported.

### Added

- `LoggableRequest`, `LoggableResponse`, `NextHandler` and `IncomingHeaders` are
  exported from the package root: they type `RequestIdMiddleware.use()`, so a
  consumer invoking it directly (in a test, say) can name them.

### Removed

- The `@types/express` optional peer dependency added in 1.0.3. With the
  declarations self-contained it serves no purpose — nothing in the published
  types names an express symbol. It stays a devDependency: the specs build
  express-shaped mocks deliberately, to prove a real express request and
  response still satisfy the contracts.

## [1.0.3] - 2026-07-29

### Fixed

- **Declared `@types/express` as an optional peer dependency.** The published
  declarations reference `Request` / `Response` / `NextFunction` from `express`
  (the HTTP interceptor, the exception filter and the request-id middleware all
  type their signatures with them), but the requirement was undeclared. A
  consumer compiling with `skipLibCheck: false` and no express types installed
  hit `error TS2307: Cannot find module 'express'` from inside
  `dist/server/index.d.ts` with nothing in `package.json` pointing at the cause.
  Present since 1.0.0 — the imports are `import type` only, so runtime was never
  affected and no express code is bundled.

  It is marked optional because nothing in the library needs express at runtime:
  a consumer on a non-express adapter (Fastify) can ignore it, as can anyone
  keeping `skipLibCheck: true` — the default the Nest CLI scaffolds.

## [1.0.2] - 2026-07-29

### Fixed

- **CommonJS consumers no longer receive ESM type declarations.** Both subpaths
  now declare `types` per condition, so `require()` resolves to the `.d.cts`
  declarations that match the `.cjs` runtime. Previously a single `types` entry
  pointed at the `.d.ts` files, which — with `"type": "module"` — TypeScript
  reads as ESM, so a project on `moduleResolution: node16` / `nodenext`
  importing from CommonJS got declarations for the wrong module format.
- Added top-level `main`, `module` and `types` so the root entrypoint also
  resolves under the legacy `moduleResolution: node` algorithm. The `./shared`
  subpath remains unresolvable in that mode, which is inherent to subpath
  exports and not fixable without a directory shim.
- Exposed `./package.json` through the `exports` map. Reading it previously
  failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`, which breaks tooling that
  inspects an installed package's manifest.
- **The `./shared` subpath now resolves under `moduleResolution: node`.** A
  `typesVersions` map points the subpath at its `.d.cts` declarations, which is
  the only mechanism that resolution algorithm understands — it predates
  `exports` and ignores it entirely. Without this, a consumer whose tsconfig
  sets `module: commonjs` without an explicit `moduleResolution` (the default
  the Nest CLI scaffolds, which falls back to `node`) got
  `error TS2307: Cannot find module '@bymax-one/nest-logger/shared'` while the
  root entrypoint resolved fine. Runtime was never affected: Node reads
  `exports`, so `require('@bymax-one/nest-logger/shared')` always worked.

### Added

- `pnpm check:exports` (`@arethetypeswrong/cli`) — packs the tarball and
  resolves every entrypoint the way each module resolution mode would, in the
  strict profile — every entrypoint in every resolution mode. Wired into CI and
  into the release workflow ahead of the publish step.

## [1.0.1] - 2026-07-29

Supply-chain and tooling hardening only. `src/` is unchanged since 1.0.0, so the
published `dist/` is identical — no runtime behaviour changes for consumers.

### Security

- Force patched `brace-expansion` on every major line still present in the dev
  tree (`1.1.17`, `2.1.3`, `5.0.8`, via `pnpm.overrides`) to clear GHSA-mh99-v99m-4gvg
  (unbounded expansion length → out-of-memory crash). The 1.x and 2.x lines are
  kept on their maintenance releases because `minimatch` 3 and 9 consume
  `brace-expansion` as a default export, which the 5.x line no longer provides.
  Dev-only: the published package has zero runtime dependencies.
- Force `qs` to `^6.15.3` (via `pnpm.overrides`) to clear GHSA-q8mj-m7cp-5q26
  (`qs.stringify` DoS). `typed-rest-client`, pulled in by Stryker, pins `qs` at
  the affected `6.15.1` exactly, so no dependency refresh could resolve it.
- Pin every third-party and GitHub-owned action to a full commit SHA, with the
  release tag kept as a trailing comment so Dependabot can still bump them. The
  org's own `bymaxone/.github` reusable workflows and composite action stay on
  the `@v1` moving tag by design, so shared-pipeline fixes keep propagating.

### Changed

- Refresh dev dependencies (NestJS 11.1.28, typescript-eslint 8.65, prettier 3.9.6,
  lint-staged 17.2, tsx 4.23.1, ts-jest 29.4.12, tinybench 6.1.2, globals 17.8, and
  their transitive closure)

## [1.0.0] - 2026-06-18

### Security

- Pin `esbuild` to `^0.28.1` (via `pnpm.overrides`) to clear CVE alerts in the
  transitive dependency brought in by `tsup`

### Fixed

- Benchmark harness (`bench/throughput.bench.ts`) migrated to the tinybench v6 API:
  result access changed from the `result.hz` scalar to `result.throughput.mean`
  (Statistics object); `.run()` is now async

### Changed

- Mutation score improved from 95.93 % → **97.42 %** (theoretical maximum); all 7
  previously-unresolved `perTest` attribution survivors eliminated via targeted test
  assertions — see [`docs/mutation_testing_results.md`](docs/mutation_testing_results.md)
- Dev dependencies bumped: commitlint 21, lint-staged 17, `@types/node` 25,
  TypeScript 5.9, Jest 30, and the full dev-dependencies group

## [0.1.0] - 2026-05-30

### Added

- `PinoLoggerService` — NestJS `LoggerService` interface compatibility plus
  structured API following the `MODULE_ACTION_RESULT` convention
  (`info`, `warnStructured`, `errorStructured`)
- Optional OpenTelemetry trace context injection (`traceId`, `spanId`,
  `traceFlags`) via Pino `mixin` with `camelCase` / `snake_case` field format
  shortcut
- `AsyncLocalStorage` context propagation — `requestId`, `tenantId`, `userId`
  automatically included in every log entry within a request scope
- HTTP logging interceptor (`HttpLoggingInterceptor`) + global exception filter
  (`HttpExceptionFilter`) + `RequestIdMiddleware` with `x-request-id` header
  support
- `PrettyDevDestination` — colorized human-readable output for development,
  auto-disabled in production
- `DefaultStdoutDestination` — JSON output to `process.stdout`
- `DestinationRegistry` — lifecycle-aware fan-out to multiple pluggable
  destinations via `ILogDestination`; destinations that throw never crash the app
- Decorators: `@InjectLogger(context?)`, `@LogContext`, `@LogPerformance`
- `BymaxLoggerModule.useNestLogger(app)` convenience helper
- `forRootAsync` support via `ConfigurableModuleBuilder` (standard NestJS
  async dynamic module pattern)
- PII redaction: 97-path default set covering passwords, tokens, MFA,
  payment card data, Brazilian documents (CPF/CNPJ/RG), and HTTP headers;
  consumer-extensible via `redactPaths`
- Size-bounded entry truncation at `maxEntrySizeBytes` (default 64 KiB) with
  `LOGGER_ENTRY_TRUNCATED` meta-log
- `sanitizeError` utility for safe Error serialization before logging
- E2E test suite (`test/e2e/`) exercising the full NestJS module lifecycle
- Throughput/allocation benchmark (`pnpm bench`) with CI budget gate
- Mutation-testing baseline (Stryker, `break: 95`) and
  `docs/mutation_testing_results.md`
- Professional CI suite: `ci.yml`, `bench.yml`, `codeql.yml`, `scorecard.yml`,
  `release.yml`, Dependabot, and issue templates

[Unreleased]: https://github.com/bymaxone/nest-logger/compare/v1.9.0...HEAD
[1.9.1]: https://github.com/bymaxone/nest-logger/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/bymaxone/nest-logger/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/bymaxone/nest-logger/compare/v1.7.1...v1.8.0
[1.7.1]: https://github.com/bymaxone/nest-logger/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/bymaxone/nest-logger/compare/v1.6.2...v1.7.0
[1.6.2]: https://github.com/bymaxone/nest-logger/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/bymaxone/nest-logger/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/bymaxone/nest-logger/compare/v1.5.3...v1.6.0
[1.5.3]: https://github.com/bymaxone/nest-logger/compare/v1.5.2...v1.5.3
[1.5.2]: https://github.com/bymaxone/nest-logger/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/bymaxone/nest-logger/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/bymaxone/nest-logger/compare/v1.4.40...v1.5.0
[1.4.40]: https://github.com/bymaxone/nest-logger/compare/v1.4.39...v1.4.40
[1.4.39]: https://github.com/bymaxone/nest-logger/compare/v1.4.38...v1.4.39
[1.4.38]: https://github.com/bymaxone/nest-logger/compare/v1.4.37...v1.4.38
[1.4.37]: https://github.com/bymaxone/nest-logger/compare/v1.4.36...v1.4.37
[1.4.36]: https://github.com/bymaxone/nest-logger/compare/v1.4.35...v1.4.36
[1.4.35]: https://github.com/bymaxone/nest-logger/compare/v1.4.34...v1.4.35
[1.4.34]: https://github.com/bymaxone/nest-logger/compare/v1.4.33...v1.4.34
[1.4.33]: https://github.com/bymaxone/nest-logger/compare/v1.4.32...v1.4.33
[1.4.32]: https://github.com/bymaxone/nest-logger/compare/v1.4.31...v1.4.32
[1.4.31]: https://github.com/bymaxone/nest-logger/compare/v1.4.30...v1.4.31
[1.4.30]: https://github.com/bymaxone/nest-logger/compare/v1.4.29...v1.4.30
[1.4.29]: https://github.com/bymaxone/nest-logger/compare/v1.4.28...v1.4.29
[1.4.28]: https://github.com/bymaxone/nest-logger/compare/v1.4.27...v1.4.28
[1.4.27]: https://github.com/bymaxone/nest-logger/compare/v1.4.26...v1.4.27
[1.4.26]: https://github.com/bymaxone/nest-logger/compare/v1.4.25...v1.4.26
[1.4.25]: https://github.com/bymaxone/nest-logger/compare/v1.4.24...v1.4.25
[1.4.24]: https://github.com/bymaxone/nest-logger/compare/v1.4.23...v1.4.24
[1.4.23]: https://github.com/bymaxone/nest-logger/compare/v1.4.22...v1.4.23
[1.4.22]: https://github.com/bymaxone/nest-logger/compare/v1.4.21...v1.4.22
[1.4.21]: https://github.com/bymaxone/nest-logger/compare/v1.4.20...v1.4.21
[1.4.20]: https://github.com/bymaxone/nest-logger/compare/v1.4.19...v1.4.20
[1.4.19]: https://github.com/bymaxone/nest-logger/compare/v1.4.18...v1.4.19
[1.4.18]: https://github.com/bymaxone/nest-logger/compare/v1.4.17...v1.4.18
[1.4.17]: https://github.com/bymaxone/nest-logger/compare/v1.4.16...v1.4.17
[1.4.16]: https://github.com/bymaxone/nest-logger/compare/v1.4.15...v1.4.16
[1.4.15]: https://github.com/bymaxone/nest-logger/compare/v1.4.14...v1.4.15
[1.4.14]: https://github.com/bymaxone/nest-logger/compare/v1.4.13...v1.4.14
[1.4.13]: https://github.com/bymaxone/nest-logger/compare/v1.4.12...v1.4.13
[1.4.12]: https://github.com/bymaxone/nest-logger/compare/v1.4.11...v1.4.12
[1.4.11]: https://github.com/bymaxone/nest-logger/compare/v1.4.10...v1.4.11
[1.4.10]: https://github.com/bymaxone/nest-logger/compare/v1.4.9...v1.4.10
[1.4.9]: https://github.com/bymaxone/nest-logger/compare/v1.4.8...v1.4.9
[1.4.8]: https://github.com/bymaxone/nest-logger/compare/v1.4.7...v1.4.8
[1.4.7]: https://github.com/bymaxone/nest-logger/compare/v1.4.6...v1.4.7
[1.4.6]: https://github.com/bymaxone/nest-logger/compare/v1.4.5...v1.4.6
[1.4.5]: https://github.com/bymaxone/nest-logger/compare/v1.4.4...v1.4.5
[1.4.4]: https://github.com/bymaxone/nest-logger/compare/v1.4.3...v1.4.4
[1.4.3]: https://github.com/bymaxone/nest-logger/compare/v1.4.2...v1.4.3
[1.4.2]: https://github.com/bymaxone/nest-logger/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/bymaxone/nest-logger/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/bymaxone/nest-logger/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/bymaxone/nest-logger/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/bymaxone/nest-logger/compare/v1.2.9...v1.3.0
[1.2.9]: https://github.com/bymaxone/nest-logger/compare/v1.2.7...v1.2.9

<!-- 1.2.8 has no link: it was merged but never tagged, so there is no v1.2.8 to compare against. See its section above. -->

[1.2.7]: https://github.com/bymaxone/nest-logger/compare/v1.2.6...v1.2.7
[1.2.6]: https://github.com/bymaxone/nest-logger/compare/v1.2.5...v1.2.6
[1.2.5]: https://github.com/bymaxone/nest-logger/compare/v1.2.4...v1.2.5
[1.2.4]: https://github.com/bymaxone/nest-logger/compare/v1.2.3...v1.2.4
[1.2.3]: https://github.com/bymaxone/nest-logger/compare/v1.2.2...v1.2.3
[1.2.2]: https://github.com/bymaxone/nest-logger/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/bymaxone/nest-logger/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/bymaxone/nest-logger/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/bymaxone/nest-logger/compare/v1.0.8...v1.1.0
[1.0.8]: https://github.com/bymaxone/nest-logger/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/bymaxone/nest-logger/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/bymaxone/nest-logger/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/bymaxone/nest-logger/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/bymaxone/nest-logger/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/bymaxone/nest-logger/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/bymaxone/nest-logger/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/bymaxone/nest-logger/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/bymaxone/nest-logger/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/bymaxone/nest-logger/releases/tag/v0.1.0
