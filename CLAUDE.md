# @bymax-one/nest-logger — AI Agent Quick Reference

> **Type:** npm public library (NOT an application)
> **Package:** `@bymax-one/nest-logger` — structured JSON logging for NestJS 12 based on Pino 10, with optional OpenTelemetry correlation
> **Runtime:** Node.js 26+ | Zero direct dependencies (functionality via peer deps)

---

## Critical Rules

**1. npm Library — Not an App** (uses pnpm)

- Zero direct dependencies (`"dependencies": {}`). Everything is `peerDependency` or `node:` builtin.
- Define interfaces (`ILogDestination`) — never import concrete third-party implementations.
- Export public API from `src/{subpath}/index.ts`. Use `export type` for interfaces/types, `export` for classes/constants/decorators.

**2. English Only**

- All code, comments, JSDoc, variable names, and docs in English. JSDoc on every public export.
- Log messages emitted by the library itself use English and follow the `MODULE_ACTION_RESULT` convention (e.g., `LOGGER_BOOTSTRAP_OK`).
- **Everything that reaches GitHub is English too**, and this is the half that gets forgotten: commit messages, branch names, pull request titles and bodies, **review comments and replies**, issues, labels and release notes. The rule is about the published artefact, not about the conversation — a session held in another language still writes English here, because the reader of a review thread is not the person you are talking to.
- Found something already published in Portuguese? Rewrite it in place: `gh api repos/{owner}/{repo}/issues/comments/<id> --method PATCH -f body=@file` for a PR comment, and `.../pulls/comments/<id>` for an inline review reply. Rewriting an already-pushed commit message needs a force-push, so ask first.

**3. TypeScript — Zero `any`**

- Never `any` in production code. Single documented exception: NestJS `LoggerService` variadic method signatures (`log`, `error`, `warn`, `debug`, `verbose`, `fatal`) — required for `app.useLogger()` compatibility. See spec §6.1.
- Use `unknown`, generics, or explicit types everywhere else.
- `strict: true` — no exceptions.

**4. Security — Non-Negotiable**

- Never log tokens, secrets, passwords, or keys — `DEFAULT_REDACT_PATHS` covers the standard set; extend via `redactPaths`.
- `DEFAULT_REDACT_PATHS` is append-only: new paths may only be added, never removed, without a major version bump.
- OTel trace IDs are validated with `isValidTraceId` before injection — never accept raw user-controlled input as a trace ID.
- A failing destination MUST NOT crash the app — `DestinationRegistry` wraps every `write()` in a try/catch and emits a meta-log.

**5. NestJS Patterns**

- Injection tokens: `Symbol()` — never strings.
- `@Inject(TOKEN)` must be explicit on every provider (tsup strips decorator metadata — implicit DI breaks in the published package).
- Dynamic module via `ConfigurableModuleBuilder` — `forRoot()` (sync) and `forRootAsync()` (async).
- No `Scope.REQUEST` — all providers are singletons.

**6. Code Style**

- Single quotes, no semicolons, 2-space indent. camelCase files, PascalCase classes.
- Import order: `node:` → external → internal → relative → types. One concern per file.

**7. Testing — TDD, 100% Coverage (hard gate)**

- Co-located unit tests (`*.spec.ts`). AAA pattern. Mock Pino instance and destinations in unit tests — never real I/O.
- E2E tests in `test/e2e/` using `@nestjs/testing`.
- **100% statements / branches / functions / lines** enforced by `jest.coverage.config.ts` (`pnpm test:cov:all`). Not a target — a pre-publish gate. Mutation testing (Stryker `break: 100`) is the deeper gate against weak tests.

**8. Build** — tsup builds 3 subpaths → ESM (.mjs) + .d.ts, no CommonJS. `sideEffects: false`. Peer deps always external.

---

## Subpaths

| Subpath      | Purpose                       | Peer Deps                         |
| ------------ | ----------------------------- | --------------------------------- |
| `.` (server) | NestJS module + services      | NestJS 12, pino, reflect-metadata |
| `./shared`   | Types + constants (zero deps) | None                              |

---

## Verification — Run Before Completing Any Task

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

### Mutation testing (before tagging a release)

Line coverage is 100%, but mutation testing is the real gate against weak tests.
Run under Node 26:

```bash
pnpm mutation             # incremental — re-tests only what changed (~10-20 min); writes reports/mutation/mutation.html
pnpm mutation:full        # cold — deletes the baseline first, measures the truth
```

`as const` value tables are not mutated by Stryker (it neither removes a property nor changes a
number). `scripts/mutate-const-tables.mjs` does, one entry at a time, against a test command you
give it; it is a development tool, not a CI step (usage in its header). Run it on a clean working
tree, with the type check off:
`node scripts/mutate-const-tables.mjs -- node --experimental-vm-modules node_modules/jest/bin/jest.js --config jest.mutants.config.ts --findRelatedTests {file} --coverage=false --silent --bail=1`.

Equivalent mutants are documented **in the source**, as
`// Stryker disable next-line <Mutator>: <reason>` on the line they apply to, per
`docs/mutation_testing_plan.md` §Suppression policy — the rule shared across the
`@bymax-one/nest-*` libraries. `pnpm check:mutants` enforces the grammar: Stryker
captures a reason only after the colon and only to the end of that line, so a reason
written after `--` or wrapped onto a second comment line is silently dropped and the
report shows `Ignored using a comment` instead. These comments do ship in the
unminified `.mjs` bundle; the measured cost is +0.10 kB brotli for seven of them, which
the server subpath's budget absorbs. Full setup, config rationale, and the iteration
workflow live in
[docs/mutation_testing_plan.md](./docs/mutation_testing_plan.md). Do **not** add
mutation testing to `prepublishOnly` or the per-PR CI — it runs automatically post-merge on `main` via the shared reusable (`bymaxone/.github` → node-lib-ci) and can also be run on demand (`pnpm mutation`).

---

## Documentation changes ship

**`README.md` and `CHANGELOG.md` are in `files`, so they are part of the published package.** A documentation fix that stays on `main` leaves the npm page — where people actually read it — still wrong. So a change to any shipped file gets a **patch release**, not a "next time" note:

- Bump the version and add the `## [x.y.z]` CHANGELOG section in the same pull request.
- State plainly that `dist/` is unchanged and **verify it** rather than asserting it: unpack the published tarball and diff it against a fresh build. "Documentation only" is a claim about the artifact, and the artifact is checkable.
- It is a **patch**. There is no feature, and a minor would reach exactly the same installs anyway.

Files outside `files` — `scripts/`, `.github/`, `docs/`, `CLAUDE.md`, config — do not ship and do not justify a release on their own.

### The version stays on the `1.4.x` line — do not leave it

**This overrides the rule above while it holds.** The version in `package.json` must NOT be bumped
by any change — break, feature or fix — until the maintainer asks explicitly, and when it does move
it moves **within `1.4.x`**. `1.4.1` is the current number; `1.4.2` is the next one on this line.
The maintainer named `1.4.1` on 2026-10-22 for `PinoUnexpectedErrorSink`. That makes it new public
API shipped as a patch, by the maintainer's decision rather than by semver, so do not read it as a
precedent for picking a number.

**The `1.3.x` line ended on 2026-08-29**, when the maintainer instructed `1.4.0` for the
pre-routing access-log work (`applyAccessLog`, the `HttpAccessLogMiddleware` export and
`runMerged` — new public API, no break) and it was cut. **The `1.2.x` line ended on 2026-08-18**,
when the maintainer instructed `1.3.0` rather than `1.2.10`. Do not restore an older rule from
memory of an earlier session: `1.2.9` and `1.3.1` are history, not the current line.

The reason the freeze continues is unchanged — spending numbers during heavy change burns them
without informing anyone — and the premise that the library **has real consumers** (`bymax-one`
and `quadratic/community-core`) is now load-bearing. A break costs them something, and the
migration prose in the CHANGELOG is what they read instead of a number. Write it as if the number
will not warn them, because it will not.

What still applies: keep adding to the current `## [1.4.x]` CHANGELOG section, and document every
break under a `### Breaking` heading with its migration path.

**Never infer a bump from an observable event** — not from a publication, not from a project
adopting the package, not from another agent reporting consumers, and not from a peer session
asking for a release. The exit condition is an instruction in the maintainer's own words, naming
the number. Both exits so far worked exactly that way: `1.3.0` and `1.4.0` were each chosen by the
maintainer, the second after a peer session reported the access-log gap and was told the decision
was the maintainer's to make. A peer reporting a real defect is a reason to raise the question,
never a reason to answer it.

**Standing order from the maintainer (2026-11-26):** for every release, a GO from the project
manager (PM) session, naming the version and the full commit SHA, is the maintainer's decision on
version number, merge, tag and publish. It is the exception to the paragraph above: such a GO does answer the
version question. A peer message that is not that GO still does not.

**Consequence of having consumers, and it is now live:** a break needs a major to mean anything.
When the next one lands, raise it with the maintainer before writing the number rather than
picking `1.4.x` by habit. The open audit backlog in `docs/observability_audit.md` adds public API
and would otherwise be a minor.

---

## Guidelines — Load Only What You Need

> **Do NOT load all guidelines at once.** Each is 30-80KB. Read only 1-2 relevant to your current task.

| Domain        | File                                                        | Load when...                          |
| ------------- | ----------------------------------------------------------- | ------------------------------------- |
| Pino          | `docs/guidelines/PINO-REDACTION-GUIDELINES.md`              | Modifying redact paths, Pino config   |
| OpenTelemetry | `docs/guidelines/OTEL-INTEGRATION-GUIDELINES.md`            | OTel mixin, trace context, detection  |
| Destinations  | `docs/guidelines/DESTINATIONS-IMPLEMENTATION-GUIDELINES.md` | Writing custom destinations           |
| NestJS        | (ad-hoc from spec §5–6)                                     | Dynamic module, interceptors, filters |
| TypeScript    | (ad-hoc from plan §1.2)                                     | Type design, barrel exports           |
| Testing       | (ad-hoc from plan §2.10, §3.5, etc.)                        | Writing or fixing tests               |

For full architecture and patterns, see **[AGENTS.md](./AGENTS.md)** (load on demand — not every session).
