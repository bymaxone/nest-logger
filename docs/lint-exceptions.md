# Lint exceptions

The security lint rules that are off for a reason of their own, why they are off, and what guards the risk
instead. `pnpm lint` runs with `--max-warnings 0`.

## `security/detect-object-injection`, off for the library sources

The rule reports every `object[name]` access whose name is a plain variable. It has no option and
recognizes no form as safe, and the plugin's own
[README](https://github.com/eslint-community/eslint-plugin-security) says the project "finds a lot of
false positives which need triage by a human". Rewriting an access as `Reflect.get` would hide it from
the rule without changing what it reads.

The plugin's
[advice on square-bracket notation](https://github.com/eslint-community/eslint-plugin-security/blob/main/docs/the-dangers-of-square-bracket-notation.md)
is to keep user input out of property names, or to filter the names through a list. Every access below
uses a number the code counts itself, a name from a list or a constant the library writes, or a key
read from the object it names. The rule stays on for
the scripts and the config files.

`scripts/check-lint-exceptions.mjs` (`pnpm check:lint-exceptions`, part of `pnpm lint`) runs the rule over `src` and
fails on a report with no row here and on a row with no report. A row is `path:line`, and `(2)` after it
means two reports on that line. The check reads only the `src` files that are not specs.

| Access                                                  | Name used                                    | What makes it safe                                                                                                                                                 |
| ------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/admin/config/resolve-admin-options.ts:76`          | `value[name]`                                | `name` is an own key from `Object.keys(value)`.                                                                                                                    |
| `src/admin/config/resolve-admin-options.ts:86`          | `copy[name]`                                 | A write to a new `{}`, and `name` passed `LABEL_NAME`. `__proto__` passes it, and assigning a string to `__proto__` is ignored, so the prototype is never changed. |
| `src/admin/utils/log-entry.util.ts:31`                  | `fields[name]`                               | Read only after `Object.hasOwn(fields, name)`.                                                                                                                     |
| `src/admin/utils/log-metric.util.ts:42`                 | `item.metric?.[LOKI_LEVEL_LABEL]`            | A constant the library defines.                                                                                                                                    |
| `src/admin/utils/log-metric.util.ts:54`                 | `item.metric?.[name]`                        | `names` is the list the caller passes, and the caller writes those names in the library.                                                                           |
| `src/admin/utils/log-page.util.ts:32`                   | `row.labels[name]`                           | `name` is an own key from `Object.keys(row.labels)`.                                                                                                               |
| `src/admin/utils/log-series.util.ts:47`                 | `cells[slot]`                                | `slot` is a number the code computes; a slot outside the array reads `undefined`, which the next line refuses.                                                     |
| `src/admin/utils/log-series.util.ts:53`                 | `item.metric?.[LOKI_LEVEL_LABEL]`            | A constant the library defines.                                                                                                                                    |
| `src/admin/utils/log-series.util.ts:144`                | `item.metric?.[EVENT_LABEL]`                 | A constant the library defines.                                                                                                                                    |
| `src/browser/__tests__/fake-page.ts:57`                 | `fake[name]`                                 | `name` comes from `NAMES`, a list in the file, and `fake` is the object built from that list. Test support, not a spec.                                            |
| `src/browser/reporter.ts:97`                            | `sampleRates?.[kind]`                        | `kind` is a literal the reporter passes itself.                                                                                                                    |
| `src/ingest/http/to-http-answer.ts:32`                  | `STATUS[outcome]`                            | `outcome` is a member of `BrowserIngestOutcome`, and `STATUS` has one entry for each.                                                                              |
| `src/ingest/services/browser-ingest.service.ts:75`      | `WEB_VITAL_THRESHOLDS[name]`                 | `validate-batch.ts` checks `name` against `WEB_VITAL_NAMES` before a report reaches the service.                                                                   |
| `src/loki/loki.destination.ts:166`                      | `this.baseLabels[LOKI_DEPLOYMENT_LABEL]`     | A constant the library defines.                                                                                                                                    |
| `src/server/utils/captured-builtins.util.ts:193`        | `values[at]`                                 | `at < values.length`. A hole reads what `for...of` would read.                                                                                                     |
| `src/server/utils/captured-builtins.util.ts:258`        | `GUARDED_BUILTINS[at]`                       | `at < GUARDED_BUILTINS.length`, over a table written in the file.                                                                                                  |
| `src/server/utils/captured-builtins.util.ts:260`        | `entry[1][member]`                           | `member !== entry[1].length`, counting up from 0.                                                                                                                  |
| `src/server/utils/captured-builtins.util.ts:263`        | `entry[0][name]`                             | `name` comes from the table, and so does the object it is read from.                                                                                               |
| `src/server/utils/captured-builtins.util.ts:327` (2)    | `guardedHolders[at]`, `[guardedMembers[at]]` | `at < guardedHolders.length`; the lists are filled together from the table, so the member name is one of the table's.                                              |
| `src/server/utils/captured-builtins.util.ts:328`        | `guardedValues[at]`                          | The third of those lists, at the same `at`.                                                                                                                        |
| `src/server/utils/exposed-client-error.util.ts:140`     | `STATUS_CODES[status]`                       | `status` is the number `getStatus()` returns, at most `MAX_CLIENT_STATUS`; a status the table lacks takes the `??` fallback.                                       |
| `src/server/utils/hide-message-in-stack.util.ts:22` (2) | `message[i]`, `message[matched]`             | `1 <= i < message.length` and `matched <= i`.                                                                                                                      |
| `src/server/utils/hide-message-in-stack.util.ts:24`     | `table[back]`                                | `back = matched - 1` with `matched > 0`; `table` is an `Int32Array`.                                                                                               |
| `src/server/utils/hide-message-in-stack.util.ts:26` (2) | `message[i]`, `message[matched]`             | The same bounds as line 22.                                                                                                                                        |
| `src/server/utils/hide-message-in-stack.util.ts:27`     | `table[i]`                                   | `i < message.length`, the length of the table.                                                                                                                     |
| `src/server/utils/hide-message-in-stack.util.ts:46` (2) | `stack[i]`, `searched[matched]`              | `i !== stack.length` counting up from 0. `matched < searched.length`: a full match falls back at once. Empty messages are filtered out first.                      |
| `src/server/utils/hide-message-in-stack.util.ts:48`     | `table[back]`                                | As line 24.                                                                                                                                                        |
| `src/server/utils/hide-message-in-stack.util.ts:50` (2) | `stack[i]`, `searched[matched]`              | The same bounds as line 46.                                                                                                                                        |
| `src/server/utils/own-field-policy.util.ts:195`         | `parts[index]`                               | `index < length`, read once; the number of parts is capped before the loop. A hole reads what `join` would read.                                                   |
| `src/server/utils/own-field-policy.util.ts:216`         | `value[index]`                               | `index < length`, read once. A hole reads what `join` would read.                                                                                                  |
| `src/server/utils/own-field-policy.util.ts:219`         | `members[index]`                             | A write to a new array of that same length, at the same `index`.                                                                                                   |
| `src/server/utils/own-field-policy.util.ts:220`         | `members[index]`                             | Reads the member written on the line above.                                                                                                                        |
| `src/server/utils/own-field-policy.util.ts:236`         | `parts[index]`                               | `index` comes from `sized.findIndex`, and `sized` is `parts.map`.                                                                                                  |
| `src/server/utils/own-field-policy.util.ts:237`         | `sized[changed]`                             | `changed === -1` is handled first.                                                                                                                                 |
| `src/server/utils/redact-path-state.util.ts:129`        | `pending[at]`                                | `at < pending.length`, over a list the function builds without holes.                                                                                              |

`hide-message-in-stack.util.spec.ts` plants a value on `Object.prototype` just past the end of the
message and before the first span, the two places a search could read outside what it holds.

## `security/detect-non-literal-regexp`, off for `normalize-url.util.ts` only

The [rule](https://github.com/eslint-community/eslint-plugin-security/blob/main/docs/rules/detect-non-literal-regexp.md)
reports a `RegExp` built from a variable, because text from outside could add a pattern that
backtracks for a very long time. `withoutRequestSecrets` builds one from the credential segments of
the request URL, and escapes every metacharacter of each segment before joining them:

```ts
declare const segments: ReadonlySet<string>
declare const SECRET_PLACEHOLDER: string
declare let result: string

const alternation = [...segments]
  .sort((left, right) => right.length - left.length)
  .map((segment) => segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|')
result = result.replace(new RegExp(alternation, 'g'), SECRET_PLACEHOLDER)
```

The source is an alternation of literals: it has no quantifier and no group, so nothing in it can
nest or repeat. The rule stays on for every other library source.
