# Lint exceptions

The lint rules that are off for a reason of their own, why they are off, and what guards the risk
instead. `pnpm lint` runs with `--max-warnings 0`.

## `security/detect-object-injection`, off for the library sources

The rule reports every `object[name]` access whose name is not a literal. It has no option and
recognizes no form as safe, and the plugin's own
[README](https://github.com/eslint-community/eslint-plugin-security) says the project "finds a lot of
false positives which need triage by a human". Rewriting an access as `Reflect.get` would hide it from
the rule without changing what it reads, so no access was rewritten for that.

The plugin's
[advice on square-bracket notation](https://github.com/eslint-community/eslint-plugin-security/blob/main/docs/the-dangers-of-square-bracket-notation.md)
is to keep user input out of property names, or to filter the names through a list. Every access below
uses a number the code counts itself, or a name from a list the library writes. The rule stays on for
the scripts and the config files.

All paths are under `src/server/utils/`.

| Access                                 | Name used                                    | What makes it safe                                                                                                                            |
| -------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `captured-builtins.util.ts:190`        | `values[at]`                                 | `at < values.length`. A hole reads what `for...of` would read.                                                                                |
| `captured-builtins.util.ts:255`        | `GUARDED_BUILTINS[at]`                       | `at < GUARDED_BUILTINS.length`, over a table written in the file.                                                                             |
| `captured-builtins.util.ts:257`        | `entry[1][member]`                           | `member !== entry[1].length`, counting up from 0.                                                                                             |
| `captured-builtins.util.ts:260`        | `entry[0][name]`                             | `name` comes from the table, and so does the object it is read from.                                                                          |
| `captured-builtins.util.ts:324` (2)    | `guardedHolders[at]`, `[guardedMembers[at]]` | `at < guardedHolders.length`; the lists are filled together from the table, so the member name is one of the table's.                         |
| `captured-builtins.util.ts:325`        | `guardedValues[at]`                          | The third of those lists, at the same `at`.                                                                                                   |
| `hide-message-in-stack.util.ts:22` (2) | `message[i]`, `message[matched]`             | `1 <= i < message.length` and `matched <= i`.                                                                                                 |
| `hide-message-in-stack.util.ts:24`     | `table[back]`                                | `back = matched - 1` with `matched > 0`; `table` is an `Int32Array`.                                                                          |
| `hide-message-in-stack.util.ts:26` (2) | `message[i]`, `message[matched]`             | The same bounds as line 22.                                                                                                                   |
| `hide-message-in-stack.util.ts:27`     | `table[i]`                                   | `i < message.length`, the length of the table.                                                                                                |
| `hide-message-in-stack.util.ts:46` (2) | `stack[i]`, `searched[matched]`              | `i !== stack.length` counting up from 0. `matched < searched.length`: a full match falls back at once. Empty messages are filtered out first. |
| `hide-message-in-stack.util.ts:48`     | `table[back]`                                | As line 24.                                                                                                                                   |
| `hide-message-in-stack.util.ts:50` (2) | `stack[i]`, `searched[matched]`              | The same bounds as line 46.                                                                                                                   |
| `own-field-policy.util.ts:195`         | `parts[index]`                               | `index < length`, read once; the number of parts is capped before the loop. A hole reads what `join` would read.                              |
| `own-field-policy.util.ts:216`         | `value[index]`                               | `index < length`, read once. A hole reads what `join` would read.                                                                             |
| `own-field-policy.util.ts:219`         | `members[index]`                             | A write to a new array of that same length, at the same `index`.                                                                              |
| `own-field-policy.util.ts:220`         | `members[index]`                             | Reads the member written on the line above.                                                                                                   |
| `own-field-policy.util.ts:236`         | `parts[index]`                               | `index` comes from `sized.findIndex`, and `sized` is `parts.map`.                                                                             |
| `own-field-policy.util.ts:237`         | `sized[changed]`                             | `changed === -1` is handled first.                                                                                                            |
| `redact-path-state.util.ts:129`        | `pending[at]`                                | `at < pending.length`, over a list the function builds without holes.                                                                         |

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
nest or repeat. The rule stays on for every other file.
