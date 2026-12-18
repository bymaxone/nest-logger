# v2.0 candidates

These are candidates for a future major release. Under DEC-322 a breaking change ships inside 1.x, marked in the CHANGELOG, so a row here is a limit to close, not a promise of a 2.0.

Changes judged too wide for a 1.x release. Each row states the limit as it holds today, what closing it
takes, and where the measurement is.

| Candidate                                        | Limit today                                                                                                                                                                                                                                                                                                                                                                                   | What closing it takes                                                                                                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Built-ins read by name while a record is written | Before a record, the guard in `src/server/utils/captured-builtins.util.ts` compares each member of `GUARDED_BUILTINS`, and the globals that hold them, with their load-time values. A member outside the table, replaced in place, is read as replaced. A built-in replaced while a record is being redacted, by a `toJSON` or a getter of that record, can be found only at the next record. | Take every built-in the runtime code reads at load and call the captured values, so that nothing is read by name after load. [Measurement](#built-ins-read-by-name-while-a-record-is-written). |
| Method calls checked by the type of the receiver | `src/server/builtins-scan.spec.ts` resolves the holder of a call from a static global, a `Global.prototype.member` called through `.call`, or a variable declared as a `WeakMap` or a `WeakSet`. A method called on any other value is looked up by its name alone, so a member of an unlisted built-in that shares a name with a row (`get`, `has`, `add`) passes.                           | Resolve the receiver of each call with the TypeScript type checker instead of the parser, and check the member against the holder of that type.                                                |

## Built-ins read by name while a record is written

Found with a TypeScript AST scan of `src/**/*.ts` (specs, `__tests__` and the guard's own file
excluded), value positions only, over the globals that `globalsIntact()` in the guard compares.

| Where the read runs                             | Sites | Files |
| ----------------------------------------------- | ----- | ----- |
| Inside a function, after host code may have run | 291   | 47    |
| At module load                                  | 48    | —     |

Of the 291 runtime sites:

| What the site reads                                                                       | Sites | Covered by the guard                                   |
| ----------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------ |
| A member that `GUARDED_BUILTINS` holds (`Reflect.get`, `Array.isArray`, `Object.keys`...) | 211   | Yes, before each record                                |
| The global itself (`new Map`, `new Set`, `String(value)`, `new RegExp`)                   | 55    | Yes, before each record, since the binding is compared |
| A member outside the table                                                                | 25    | No                                                     |

The 25 sites outside the table:

| File                                                 | Global and use                         | Lines                                                     |
| ---------------------------------------------------- | -------------------------------------- | --------------------------------------------------------- |
| `src/observability/logger-health.indicator.ts`       | `Object.freeze`                        | 51, 54                                                    |
| `src/server/config/default-options.ts`               | `Object.freeze`                        | 39, 100, 106, 118, 119, 121, 122, 124, 129, 133, 134, 137 |
| `src/server/config/drop-unset-options.ts`            | `Object.is`                            | 134                                                       |
| `src/server/config/validate-options.ts`              | `Number.isFinite`, `Object.values`     | 55, 213, 297                                              |
| `src/server/decorators/inject-logger.decorator.ts`   | `Reflect.defineMetadata`               | 49                                                        |
| `src/server/decorators/log-performance.decorator.ts` | `Number.isFinite`                      | 75                                                        |
| `src/server/services/destination-health.service.ts`  | `Number.POSITIVE_INFINITY` (read-only) | 143                                                       |
| `src/server/sinks/pino-unexpected-error.sink.ts`     | `Number.isSafeInteger`                 | 127                                                       |
| `src/server/utils/destination-to-stream.ts`          | `Number.isFinite`                      | 124                                                       |
| `src/server/utils/is-plain-record.util.ts`           | `Object.prototype` (read-only)         | 16                                                        |
| `src/server/utils/semconv-exception.util.ts`         | `Number.POSITIVE_INFINITY` (read-only) | 106                                                       |

Line numbers drift as the files change; re-run the scan rather than trusting them. The counts were
taken before `JSON`, `WeakMap` and `WeakSet` joined the globals the guard compares, less the
`propertyIsEnumerable` read that is now captured at load.

The scan sees reads of a global by name only. Methods called through an instance (`text.charCodeAt`,
`set.delete`, a `for...of` over an array) reach the built-in prototypes without naming a global.
