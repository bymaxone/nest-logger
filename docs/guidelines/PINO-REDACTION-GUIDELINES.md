# Pino Redaction Guidelines — `@bymax-one/nest-logger`

> **Version:** 2.0.0
> **Last updated:** 2026-08-12
> **Target:** Pino 10.x. `fast-redact` 3.x only for consumer `redactPaths` and the legacy strategy.
> **Related documents:** `src/server/utils/redact-by-name.util.ts` (the engine),
> `src/server/constants/default-redact-paths.constants.ts` (the name set),
> `docs/observability_audit.md` (why it changed)

---

## ⚠️ Read this first — the default engine changed in `1.2.0`

**`fast-redact` is no longer what redacts by default.** Sections 2, 3 and 8 below describe
the path-matching engine, which now backs only two things: the consumer's own `redactPaths`
option, and the opt-in `redactStrategy: 'paths'` escape hatch. They are kept because both are
still supported and because the path syntax is still what `redactPaths` takes.

The DEFAULT is a single recursive **snapshotting walk** keyed on FIELD NAME
(`src/server/utils/redact-by-name.util.ts`). What it changes for anyone editing redaction:

|                | path engine (legacy)                              | name walk (default)                                          |
| -------------- | ------------------------------------------------- | ------------------------------------------------------------ |
| Match on       | an exact path or wildcard shape                   | the KEY NAME, anywhere it appears                            |
| Depth          | four levels; deeper LEAKED                        | 100 levels; a deeper CONTAINER is DROPPED, never emitted     |
| Casing         | case-sensitive                                    | case-INSENSITIVE (HTTP headers are case-insensitive by spec) |
| Cost           | grows with the PATH COUNT; ~107 µs/entry          | grows with the payload; ~3.6 µs/entry                        |
| Adding a field | add it at every depth                             | add the name once to `REDACT_COMMON_FIELDS`                  |
| Output         | the source object, censored in place at stringify | a snapshot — every value read exactly once                   |

**Why a snapshot rather than the cheaper copy-on-write:** returning a clean subtree by
reference left every accessor in it to be evaluated a SECOND time by `JSON.stringify`, and a
stateful getter (or a `toJSON`) can answer clean to the walk and `{ password }` to the
serializer. Inspection cannot close that window; reading once and pinning the result can.

**Three shapes carry rules that are easy to break** — all three were live leaks found in review:

- **`Error`** is cloned through its prototype and descriptors, so it stays an `Error` for Pino's
  `err` serializer while its enumerable properties are censored. `message` / `stack` are own but
  NON-enumerable, so a spread would drop them silently.
- **Anything with `toJSON`** is inspected through that method's OUTPUT, because that is what
  reaches the log — EXCEPT at the root of a record, which Pino iterates rather than serializes.
  Honouring it there replaces the whole record and discards `logKey`, `msg` and everything else.
  A method can also RENAME what it exposes (`{ password, toJSON: () => ({ value: this.password }) }`
  emitted the secret under `value`), so when the SOURCE carries a sensitive own key the method is
  not trusted and the whole value is censored. Calling `toJSON` against a sanitized copy instead —
  the obvious fix — was rejected: it throws on every method that reads an internal slot rather than
  an own property (`Date.prototype.toJSON.call({ ...date })` is `toISOString is not a function`).
  Under `redactStrategy: 'paths'` the record walk's sensitive set is empty outside an `Error` and
  the paths run on its output, so `utils/redact-path-state.util.ts` searches own properties for the
  names the paths end in. The README states the rule.
- **`ArrayBuffer` views** (`Buffer`, typed arrays) are returned untouched, as a cost bound:
  `Buffer` has a `toJSON` that would materialise a `{ type, data: number[] }` copy per entry.
  This is the ONLY path that hands back a caller-controlled reference, so it is also the only one
  where a second read matters — `JSON.stringify` reads `toJSON` again from that reference. An
  **accessor** `toJSON` is therefore disqualified from it even when the method it returned IS
  `Buffer.prototype.toJSON`: a getter answering that here and a `{ password }` factory there leaked
  in clear. `toJSON` is resolved along the prototype chain exactly once per value.

**What the name walk cannot catch, by construction.** It matches KEY NAMES, so a secret that
arrives under a name nobody declared sensitive is emitted — and no amount of hardening changes
that. Worth stating plainly, because two reported "leaks" were really this:

- `logger.log('x', { renamed: user.password })` — the caller chose the key. `renamed` is not in
  the set, so it is emitted. Identical in kind to a `toJSON` that renames NESTED state
  (`() => ({ v: this.inner.password })`): the source-key check above is shallow and does not
  see it. Cover the name, or do not put the value in the log.
- A **primitive at the depth boundary** is emitted rather than replaced by the sentinel. That is
  not a hole: its key was matched by the parent at level 100, the last container walked. The
  ceiling bounds RECURSION, and only a container recurses — which is why following a `toJSON`
  output counts as a level too, or a chain of methods each returning a fresh `toJSON`-bearing
  object would never repeat, never match the ancestor set, and never reach the ceiling.

**Where redaction is applied** — four hooks, and each covers something the others cannot:

| Hook                        | Covers                                                | Why the others miss it                                          |
| --------------------------- | ----------------------------------------------------- | --------------------------------------------------------------- |
| `formatters.log`            | the merged record (mixin + caller object)             | —                                                               |
| `formatters.bindings`       | `base` — carries consumer-supplied `service` metadata | base never reaches `formatters.log`; runs once, at construction |
| every serializer's output   | fields a serializer PRODUCES                          | `formatters.log` runs BEFORE serializers                        |
| `PinoLoggerService.child()` | child bindings                                        | Pino pre-serializes them into `chindings` before any formatter  |

---

## Table of Contents

1. [Why declarative redaction](#1-why-declarative-redaction)
2. [How `pino.redact` works under the hood](#2-how-pinoredact-works-under-the-hood)
3. [Path syntax — what works and what does NOT](#3-path-syntax)
4. [Default registry (`DEFAULT_REDACT_PATHS`)](#4-default-registry)
5. [How to extend safely](#5-how-to-extend-safely)
6. [Compliance — LGPD, GDPR, PCI DSS](#6-compliance)
7. [Auditing the registry at runtime](#7-auditing-the-registry-at-runtime)
8. [Performance budget](#8-performance-budget)
9. [Anti-patterns](#9-anti-patterns)
10. [Test checklist](#10-test-checklist)

---

## 1. Why declarative redaction

Production logs flow through multiple layers (stdout → local agent → OTLP backend → storage → query). Every hop is an opportunity for **PII or credential leakage** if the application logs sensitive data literally. Possible strategies:

| Strategy                                               | Trade-off                                                       |
| ------------------------------------------------------ | --------------------------------------------------------------- |
| **Don't log anything structured**                      | Kills observability                                             |
| **Manual redaction at each call site**                 | Easy to forget; high human risk                                 |
| **Downstream sanitization (in the Loki/Vector agent)** | Delays protection; the leak is already in stdout                |
| **Centralized declarative redaction** ✅               | Single source of truth; compiled at init; zero per-log overhead |

The lib adopts the declarative option via `pino.redact` (`fast-redact` engine).

---

## 2. How `pino.redact` works under the hood

`fast-redact` (`davidmarkclements/fast-redact`) takes the list of paths and **compiles a specialized JavaScript function** via `new Function(...)` at initialization. That function:

1. Accesses each path directly (no regex, no tree-walking)
2. Replaces the value with the configured `censor` (`'[REDACTED]'` by default)
3. Restores the original value after JSON serialization (it does not mutate the caller's object)

**Per-log impact:** ~3% with 100 paths; ~5% with 200 paths. Above 200, consider a custom serializer.

```typescript
// What happens in ms-zero:
const compiled = fastRedact({
  paths: ['*.password', 'req.headers.authorization'],
  censor: '[REDACTED]'
})
const logEntry = { req: { headers: { authorization: 'Bearer xyz' }, body: { password: 'secret' } } }
const safeJson = compiled(logEntry)
// → '{"req":{"headers":{"authorization":"[REDACTED]"},"body":{"password":"[REDACTED]"}}}'
```

---

## 3. Path syntax

### 3.1 What works

| Pattern                      | Match                                                      |
| ---------------------------- | ---------------------------------------------------------- |
| `'a.b.c'`                    | Absolute path — `obj.a.b.c`                                |
| `'*.password'`               | Any `password` key at **one level** (direct child of root) |
| `'*.*.password'`             | Any `password` at **two levels**                           |
| `'req.headers["x-api-key"]'` | Bracket syntax for keys with hyphens/quotes                |
| `'arr[0].secret'`            | Fixed array index                                          |
| `'arr[*].secret'`            | Array wildcard (any index)                                 |

### 3.2 What does **NOT** work

⚠️ **Recursive wildcard (`**`) does NOT exist.\*\*

```typescript
// You expect: redact password at any depth ❌
redactPaths: ['**.password'] // ERROR — invalid syntax in fast-redact

// You expect: redact password recursively ❌
redactPaths: ['*.password'] // Only redacts password at 1 level
```

**Solution**: list paths by depth explicitly:

```typescript
const depth = (field: string) => ['*', '*.*', '*.*.*', '*.*.*.*'].map((p) => `${p}.${field}`)

redactPaths: [
  ...depth('password'), // generates ['*.password', '*.*.password', '*.*.*.password', '*.*.*.*.password']
  ...depth('cpf')
  // ...
]
```

The lib applies this strategy by default — see §4.

### 3.3 Edge cases

- **`undefined` in path**: `fast-redact` silently ignores (does not throw).
- **Duplicate path**: `fast-redact` 3.x throws on duplicate paths in the input array. Always dedupe before passing: `Array.from(new Set(paths))`. The lib's `compileRedactPaths` util (at `src/server/utils/compile-redact-paths.util.ts`) does this automatically.
- **Reserved words in path**: use bracket syntax: `'obj["new"]'` instead of `'obj.new'`.

---

## 4. Default registry

See the canonical file: [`src/server/constants/default-redact-paths.constants.ts`](../../src/server/constants/default-redact-paths.constants.ts).

**Current coverage.** Under the default strategy the contract is the NAME LIST
(`REDACT_COMMON_FIELDS`, <!--derived:fields-->71<!--/derived--> names), matched case-insensitively down to 100 levels of nesting;
past that a value is dropped rather than emitted. The path
expansion below is what `DEFAULT_REDACT_PATHS` still produces for the legacy strategy —
`fields × 5 + absolute` (the record root plus wildcard depths 1–4), derived rather than fixed:

| Category            | Fields (count)                                                                                                 | Depth | Generated paths                            |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------ |
| Passwords           | 5 (`password`, `passwordHash`, `passwordConfirm`, `newPassword`, `oldPassword`)                                | 0-4   | 25                                         |
| Tokens              | 6 (`token`, `accessToken`, `refreshToken`, `idToken`, `apiKey`, `apiSecret`)                                   | 0-4   | 30                                         |
| MFA                 | 3 (`mfaSecret`, `mfaRecoveryCodes`, `totpSecret`)                                                              | 0-4   | 15                                         |
| Generic secrets     | 4 (`secret`, `clientSecret`, `signingSecret`, `privateKey`)                                                    | 0-4   | 20                                         |
| Payment (PCI DSS)   | 5 (`cardNumber`, `cardCvv`, `cvv`, `cvc`, `cardExpiry`)                                                        | 0-4   | 25                                         |
| BR documents (LGPD) | 3 (`cpf`, `cnpj`, `rg`)                                                                                        | 0-4   | 15                                         |
| Email (PII)         | 1 (`email`)                                                                                                    | 0-4   | 5                                          |
| HTTP header names   | 5 (`authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`)                                       | 0-4   | 25                                         |
| Other spellings     | 39 (snake and kebab forms of the secrets, session and CSRF names, and the later additions)                     | 0-4   | 195                                        |
| HTTP headers        | 5 (absolute `req.headers` / `res.headers` paths)                                                               | —     | 5                                          |
| **Total**           | **<!--derived:fields-->71<!--/derived--> fields via depth + <!--derived:absolute-->5<!--/derived--> absolute** | —     | **<!--derived:paths-->360<!--/derived-->** |

### When the consumer SHOULD extend

- Domain-specific tokens (`*.gameServerKey`, `*.webhookSignature`)
- Additional BR documents (`*.tituloEleitor`, `*.cnh`)
- Sensitive internal IDs if LGPD requires (`*.cpfClienteFinal`)

### When NOT to redact

- Internal IDs (`userId`, `accountId`) — needed for query/correlation
- Timestamps, levels, technical metrics
- Service metadata (`service.name`, `service.version`)

---

## 5. How to extend safely

> The merge + dedupe logic lives in `compileRedactPaths` at `src/server/utils/compile-redact-paths.util.ts` (note: `utils/`, not `config/`). It accepts the consumer's `redactPaths` array and the `shouldDisableDefaultRedact` flag, merges with `DEFAULT_REDACT_PATHS`, dedupes via `Array.from(new Set(...))`, and returns the compiled path list passed to `pino.redact`.

```typescript
BymaxLoggerModule.forRoot({
  service: { name: 'finance-api', version: '1.2.3' },
  redactPaths: [
    // adds, does not replace
    '*.gameServerKey',
    '*.webhookSignature',
    'body.creditCard.*', // redacts ALL fields inside creditCard
    'res.body.secret' // absolute path
  ]
})
```

The lib **merges** with `DEFAULT_REDACT_PATHS` (does not replace). To fully replace (dangerous):

```typescript
BymaxLoggerModule.forRoot({
  service: { name: 'finance-api', version: '1.2.3' },
  shouldDisableDefaultRedact: true,
  redactPaths: ['*.password']
})
```

> ⚠️ `shouldDisableDefaultRedact: true` emits a bootstrap warning (`LOGGER_BOOTSTRAP_WARNING`). The `compileRedactPaths` util's hot-path dedup MAY look like dead code to Stryker — but it's load-bearing. Add a JSDoc comment explaining the dedup intent so Stryker mutations leave the dedup logic intact, and keep mutation coverage on the function as a whole.

### Custom censor

```typescript
BymaxLoggerModule.forRoot({
  service: { name: 'my-app', version: '1.0.0' },
  redactCensor: '***'
})
```

Censor can be a function (preserves type):

```typescript
redactCensor: (value, path) =>
  typeof value === 'number' ? 0 : typeof value === 'string' ? '' : null
```

---

## 6. Compliance

### LGPD (Brazil) — Article 14 "sensitive personal data"

Lib default fields covering LGPD: `email`, `cpf`, `cnpj`, `rg`. Additional fields to consider per app scope: `tituloEleitor`, `cnh`, `nis`, phone number.

> **Name alone is NOT PII under LGPD Art. 5 III** (it's only PII when combined with identifying context). Do NOT redact `nome` by default — that breaks legitimate logging of audit trails (`AUDIT_USER_NAMED_<X>`). Redact only when combined with identifying data (CPF, email).

> ⚠️ **`email`** is in the default list but can be disabled if the app justifies logging (e.g., multi-tenant authentication where email is the primary identifier). Conscious decision.

### GDPR (EU)

Covered fields: `email`. Add per scope: `phoneNumber`, `address`, `dateOfBirth`, `ipAddress`. **Note**: `ipAddress` is PII under GDPR but frequently required in HTTP logs — conscious decision.

### PCI DSS

Covered: `cardNumber`, `cvv`/`cvc`, `cardExpiry`, `cardCvv`. **NEVER** log full PAN, CVV, or track data. The lib redacts by default; the consumer MUST NOT override.

---

## 7. Auditing the registry at runtime

```typescript
import { Inject, Injectable } from '@nestjs/common'
import {
  LOGGER_OPTIONS_TOKEN,
  DEFAULT_REDACT_PATHS,
  type BymaxLoggerModuleOptions
} from '@bymax-one/nest-logger'

@Injectable()
export class LogAuditService {
  constructor(@Inject(LOGGER_OPTIONS_TOKEN) private readonly opts: BymaxLoggerModuleOptions) {}

  /** Returns the effective list of redact paths (default + custom). */
  listActiveRedactPaths(): readonly string[] {
    if (this.opts.shouldDisableDefaultRedact) return this.opts.redactPaths ?? []
    return Array.from(new Set([...DEFAULT_REDACT_PATHS, ...(this.opts.redactPaths ?? [])]))
  }

  /** CI gate: ensure expected paths are present. */
  assertRequiredPathsPresent(required: readonly string[]): void {
    const active = new Set(this.listActiveRedactPaths())
    for (const p of required) {
      if (!active.has(p)) throw new Error(`Missing required redact path: ${p}`)
    }
  }
}
```

Use in **E2E tests** to ensure the app provides the paths the domain requires.

---

## 8. Performance budget

| # paths | Throughput impact | Recommendation                                            |
| ------- | ----------------- | --------------------------------------------------------- |
| ≤ 100   | < 3%              | No action                                                 |
| 100-200 | 3-5%              | Acceptable; monitor                                       |
| 200-400 | 5-10%             | Audit — likely redundant paths                            |
| > 400   | > 10%             | Refactor — use a custom serializer or group by sub-object |

Under the default name walk the cost tracks the PAYLOAD, not a path count: ~3.6 µs/entry
(~274 k logs/s on the shipped configuration) against ~107 µs/entry (~9.3 k logs/s) for the
path expansion it replaced. Throughput is governed by the `pnpm bench` gate, which measures
the configuration the package actually ships — see `bench/README.md` for the calibration
history and the measured cost of each design.

---

## 9. Anti-patterns

❌ **Redacting level/timestamp**: breaks parseable JSON
❌ **Redact with invalid path**: silently does not work — always validate with a test
❌ **`redactCensor` that mutates the input**: a censor function MUST NOT mutate the received value
❌ **Logging before bootstrap**: `BymaxLoggerModule.forRoot` must complete before calling `logger.info`
❌ **Trusting `'**'`**: parses as a single literal star (fast-redact only supports single-level `\*`wildcard, never recursive`\*\*`). The path silently matches nothing — tests MUST verify each depth via the `depth(n)` helper, never assume recursive coverage.

---

## 10. Test checklist

Every deployment must have tests ensuring:

- [ ] `DEFAULT_REDACT_PATHS.length` matches `REDACT_COMMON_FIELDS.length × 5 + REDACT_ABSOLUTE_PATHS.length`
- [ ] `compileRedactPaths(extras, false)` includes defaults AND extras, with no duplicates
- [ ] `compileRedactPaths(extras, true)` returns only extras
- [ ] A log with `{ password: 'x' }` produces JSON with `"password":"[REDACTED]"`
- [ ] A log with `{ user: { password: 'x' } }` produces `"password":"[REDACTED]"` (depth 2)
- [ ] A log with `{ a: { b: { c: { d: { password: 'x' } } } } }` (depth 5) does **not** redact (expected — outside the 4-level budget) — document in the test
- [ ] `redactCensor: '***'` replaces the value with `***`
- [ ] `shouldDisableDefaultRedact: true` emits a bootstrap warning

---

## References

- [fast-redact README](https://github.com/davidmarkclements/fast-redact)
- [Pino redaction docs](https://github.com/pinojs/pino/blob/main/docs/redaction.md)
- [LGPD Law nº 13.709/2018](http://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm)
- [GDPR Article 4 — definitions](https://gdpr-info.eu/art-4-gdpr/)
- [PCI DSS v4.0 Requirement 3 — protect stored account data](https://www.pcisecuritystandards.org/document_library/)
