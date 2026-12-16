/**
 * @fileoverview Tests of the lint-exceptions completeness gate: how the table is read, how reports and rows are
 * compared, and the command's exit status on a repository with one access listed and one not, so the gate is
 * held by a test and not by a habit.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { differences, RULE, rowsOf } from './check-lint-exceptions.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, 'scripts', 'check-lint-exceptions.mjs')

/** What the real ESLint config reads: itself and the TypeScript projects it names. */
const CONFIG = [
  'eslint.config.mjs',
  'tsconfig.json',
  'tsconfig.browser.json',
  'tsconfig.browser.test.json'
]

/** A document with the rule's section, holding the given table lines, and a section after it. */
function document(...lines) {
  return [
    '# Lint exceptions',
    '',
    `## \`${RULE}\`, off for the library sources`,
    '',
    '| Access | Name used | What makes it safe |',
    '| --- | --- | --- |',
    ...lines,
    '',
    '## `security/detect-non-literal-regexp`, off for one file',
    '',
    '| `src/other.ts:1` | `x` | Not this rule. |'
  ].join('\n')
}

describe('rowsOf', () => {
  /** A row names a path from the root and a line; `(n)` is the number of reports on that line. */
  it('reads the path, the line and the count of each row', () => {
    const rows = rowsOf(
      document(
        '| `src/a.ts:3` | `a[i]` | Bounded. |',
        '| `src/b.ts:7` (2) | `b[i]`, `b[j]` | Bounded. |'
      )
    )
    assert.deepEqual(
      [...rows],
      [
        ['src/a.ts:3', 1],
        ['src/b.ts:7', 2]
      ]
    )
  })

  /** The next section's rows belong to another rule and must not be counted for this one. */
  it('stops at the next section', () => {
    assert.equal(
      rowsOf(document('| `src/a.ts:3` | `a[i]` | Bounded. |')).has('src/other.ts:1'),
      false
    )
  })

  /** A row listed twice would let one report cover two rows, or hide a typo in a line number. */
  it('refuses a line listed twice', () => {
    assert.throws(
      () =>
        rowsOf(document('| `src/a.ts:3` | `a[i]` | One. |', '| `src/a.ts:3` | `a[j]` | Two. |')),
      /lists src\/a\.ts:3 twice/
    )
  })

  /** A row counted as zero reports would pass without a report, which is the stale row the gate exists to fail. */
  it('refuses a row that counts no report', () => {
    assert.throws(
      () => rowsOf(document('| `src/a.ts:3` (0) | `a[i]` | Bounded. |')),
      /counts no report/
    )
  })

  /** A document that lost its section or its rows would pass for "no accesses", which is the failure it guards. */
  it('refuses a document without the section or without rows', () => {
    assert.throws(() => rowsOf('# Lint exceptions\n'), /has no section/)
    assert.throws(() => rowsOf(document()), /has no rows/)
  })
})

describe('differences', () => {
  const documented = new Map([
    ['src/a.ts:3', 1],
    ['src/a.ts:20', 2]
  ])

  /** Equal sets are the passing case. */
  it('finds nothing when the reports and the rows agree', () => {
    assert.deepEqual(differences(new Map(documented), documented), [])
  })

  /** A report with no row is a new access nobody reviewed. */
  it('names a report that has no row', () => {
    const reported = new Map([...documented, ['src/a.ts:5', 1]])
    assert.deepEqual(differences(reported, documented), [
      'src/a.ts:5: 1 access(es) reported and no row in docs/lint-exceptions.md'
    ])
  })

  /** A row with no report describes code that moved or went away. */
  it('names a row that has no report', () => {
    const reported = new Map([['src/a.ts:3', 1]])
    assert.deepEqual(differences(reported, documented), [
      'src/a.ts:20: a row in docs/lint-exceptions.md and no access reported there'
    ])
  })

  /** A second access on a listed line is as unreviewed as one on a new line. */
  it('names a line whose count differs, and sorts by file and then by line number', () => {
    const reported = new Map([
      ['src/a.ts:3', 2],
      ['src/a.ts:20', 2],
      ['src/a.ts:100', 1],
      ['src/9.ts:1', 1]
    ])
    assert.deepEqual(differences(reported, documented), [
      'src/9.ts:1: 1 access(es) reported and no row in docs/lint-exceptions.md',
      'src/a.ts:3: 2 reported and 1 in the row of docs/lint-exceptions.md',
      'src/a.ts:100: 1 access(es) reported and no row in docs/lint-exceptions.md'
    ])
  })
})

describe('the command', () => {
  const scratch = mkdtempSync(join(ROOT, 'node_modules', '.lint-exceptions-'))
  after(() => rmSync(scratch, { recursive: true, force: true }))

  /**
   * A repository of its own, under `node_modules` so the plugins resolve from the real install, with the real
   * ESLint config, one source file and the given table lines.
   */
  function repository(name, source, ...lines) {
    const root = join(scratch, name)
    mkdirSync(join(root, 'src', 'server', 'utils'), { recursive: true })
    mkdirSync(join(root, 'docs'))
    for (const file of CONFIG) copyFileSync(join(ROOT, file), join(root, file))
    writeFileSync(join(root, 'src', 'server', 'utils', 'sample.util.ts'), source)
    writeFileSync(join(root, 'docs', 'lint-exceptions.md'), document(...lines))
    return spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' })
  }

  const ACCESS =
    'export function read(table: Record<string, number>, key: string): number {\n  return table[key] ?? 0\n}\n'
  const ROW = '| `src/server/utils/sample.util.ts:2` | `table[key]` | Bounded. |'

  /** The rule is off in the config; the gate must turn it on, or it would see no access at all. */
  it('passes when the one access has its row', () => {
    const run = repository('listed', ACCESS, ROW)
    assert.equal(run.status, 0, run.stderr)
  })

  /** The case the gate exists for: a new `obj[key]` in `src` with no row. */
  it('fails on an access that has no row', () => {
    const run = repository(
      'unlisted',
      ACCESS,
      '| `src/server/utils/sample.util.ts:99` | `x[y]` | Bounded. |'
    )
    assert.equal(run.status, 1)
    assert.match(run.stderr, /sample\.util\.ts:2: 1 access\(es\) reported and no row/)
    assert.match(run.stderr, /sample\.util\.ts:99: a row .* and no access reported there/)
  })

  /** The same file with no access at all: every row is then stale. */
  it('fails on a row that has no report', () => {
    const run = repository('stale', 'export const none = 1\n', ROW)
    assert.equal(run.status, 1)
    assert.match(run.stderr, /sample\.util\.ts:2: a row .* and no access reported there/)
  })
})
