/**
 * @fileoverview Tests of the documented-counts guard: what it derives from the constants, which stale figures it
 * rejects, and that it fails when a document loses its markers, with the command run on real directories.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkDocument, checkRepository, derive } from './check-doc-counts.mjs'

/** Limits on every child process; a hung one is killed outright and the call fails with ETIMEDOUT. */
const CHILD_LIMITS = { timeout: 60_000, killSignal: 'SIGKILL' }

const SCRIPT = fileURLToPath(new URL('./check-doc-counts.mjs', import.meta.url))
const CONSTANTS = 'src/server/constants/default-redact-paths.constants.ts'
const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const source = (names, absolute, depth = 4) =>
  [
    `export const REDACT_MAX_DEPTH = ${depth} as const`,
    `export const REDACT_COMMON_FIELDS: readonly string[] = [${names.map((n) => `'${n}'`).join(', ')}] as const`,
    `export const REDACT_ABSOLUTE_PATHS: readonly string[] = [${absolute.map((n) => `'${n}'`).join(', ')}]`
  ].join('\n')

const mark = (name, figure) => `<!--derived:${name}-->${figure}<!--/derived-->`

/** Three names, two absolute paths and depth 4: 3 * 5 + 2 = 17 expanded paths. */
const COUNTS = derive(source(['a', 'b', 'c'], ['x', 'y']))

const table = (rows, total) =>
  [
    '| Category | Fields (count) | Depth | Generated paths |',
    '| --- | --- | --- | --- |',
    ...rows,
    `| **Total** | ${total} | — | **17** |`
  ].join('\n')

function repository(files) {
  const root = mkdtempSync(join(tmpdir(), 'doc-counts-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const GOOD_TABLE = table(
  [
    '| One | 1 (`a`) | 0-4 | 5 |',
    '| Two | 2 (`b`, `c`) | 0-4 | 10 |',
    '| Header | 2 (absolute) | — | 2 |'
  ],
  '3'
)

const GOOD = {
  [CONSTANTS]: source(['a', 'b', 'c'], ['x', 'y']),
  'docs/OBSERVABILITY-CONTRACT.md': `- ${mark('fields', 3)} names\n`,
  'docs/guidelines/PINO-REDACTION-GUIDELINES.md': `${mark('paths', 17)} paths\n\n${GOOD_TABLE}\n`
}

describe('derive', () => {
  it('counts the names, the absolute paths and the expansion at the declared depth', () => {
    assert.deepEqual(COUNTS, { fields: 3, absolute: 2, paths: 17 })
    assert.equal(derive(source(['a'], [], 2)).paths, 3)
  })

  it('refuses a list that is not made of string literals', () => {
    const text = source(['a'], ['x']).replace("['a']", '[name]')
    assert.throws(() => derive(text), /not a string literal/)
  })

  it('refuses a constant that is not an array literal', () => {
    const text = source(['a'], ['x']).replace("['x']", 'build()')
    assert.throws(() => derive(text), /not an array literal/)
  })
})

describe('checkDocument', () => {
  it('accepts every figure that equals the source', () => {
    const text = `${mark('fields', 3)} ${mark('absolute', 2)} ${mark('paths', 17)}`
    assert.deepEqual(checkDocument(text, COUNTS), { problems: [], markers: 3, table: false })
  })

  it('rejects a figure left at an older count', () => {
    const { problems } = checkDocument(`${mark('fields', 2)} names`, COUNTS)
    assert.deepEqual(problems, ['states 2 for "fields", the source holds 3'])
  })

  it('reads a figure with spaces, a newline or a tag in it and compares it like any other', () => {
    for (const figure of [' 3 ', '3\n', '999<em>x</em>', '']) {
      const { problems, markers } = checkDocument(
        `<!--derived:fields-->${figure}<!--/derived-->`,
        COUNTS
      )
      assert.equal(markers, 1)
      assert.deepEqual(problems, [`states ${figure} for "fields", the source holds 3`])
    }
  })

  it('reports every tag that does not pair, whatever shape the near miss has', () => {
    const cases = [
      ['<!--derived:fields-->3', 'the "fields" count is not closed'],
      [
        '<!--derived:fields-->3<!--derived:paths-->17<!--/derived-->',
        'the "fields" count is not closed'
      ],
      ['3<!--/derived-->', 'a closing tag has no opening tag'],
      [
        '<!--derived:Fields-->3<!--/derived-->',
        'a derived tag is malformed: <!--derived:Fields-->'
      ],
      ['<!--derived-->3<!--/derived-->', 'a derived tag is malformed: <!--derived-->'],
      [
        '<!-- derived:fields -->3<!--/derived-->',
        'a derived tag is malformed: <!-- derived:fields -->'
      ],
      ['<!--derived:fields-->3<!-- /derived -->', 'a derived tag is malformed: <!-- /derived -->'],
      ['<!--derived:fields', 'a derived tag is malformed: <!--derived:fields']
    ]
    for (const [text, expected] of cases)
      assert.ok(checkDocument(text, COUNTS).problems.includes(expected), `${text} -> ${expected}`)
  })

  it('rejects a marker whose name it does not know', () => {
    const { problems } = checkDocument(mark('names', 3), COUNTS)
    assert.deepEqual(problems, ['unknown derived count "names"'])
  })

  it('accepts a category table whose rows add up', () => {
    const rows = [
      '| One | 1 (`a`) | 0-4 | 5 |',
      '| Two | 2 (`b`, `c`) | 0-4 | 10 |',
      '| Header | 2 (absolute) | — | 2 |'
    ]
    assert.deepEqual(checkDocument(table(rows, '3'), COUNTS).problems, [])
  })

  it('rejects a row left behind when a name was added', () => {
    const rows = [
      '| One | 1 (`a`) | 0-4 | 5 |',
      '| Two | 1 (`b`) | 0-4 | 5 |',
      '| Header | 2 (absolute) | — | 2 |'
    ]
    assert.deepEqual(checkDocument(table(rows, '3'), COUNTS).problems, [
      'the category rows add up to 2 names, the source holds 3',
      'the category rows add up to 12 paths, the source expands to 17'
    ])
  })

  it('rejects a row with no number where one belongs', () => {
    const rows = ['| One | none | 0-4 | 17 |']
    assert.deepEqual(checkDocument(table(rows, '3'), COUNTS).problems, [
      'a category row has no number where the count or the generated paths belong'
    ])
  })

  it('leaves a table that is not the category table alone', () => {
    const text = '| Category | Name |\n| --- | --- |\n| One | x |'
    assert.deepEqual(checkDocument(text, COUNTS), { problems: [], markers: 0, table: false })
  })
})

describe('checkRepository', () => {
  it('passes when every document agrees', () => {
    const result = checkRepository(repository(GOOD))
    assert.equal(result.ok, true)
    assert.match(result.messages[0], /3 names, 17 paths/)
  })

  it('fails when a name is added and a document keeps the old count', () => {
    const root = repository({ ...GOOD, [CONSTANTS]: source(['a', 'b', 'c', 'd'], ['x', 'y']) })
    const result = checkRepository(root)
    assert.equal(result.ok, false)
    assert.deepEqual(result.messages, [
      'docs/OBSERVABILITY-CONTRACT.md: states 3 for "fields", the source holds 4',
      'docs/guidelines/PINO-REDACTION-GUIDELINES.md: states 17 for "paths", the source holds 22',
      'docs/guidelines/PINO-REDACTION-GUIDELINES.md: the category rows add up to 3 names, the source holds 4',
      'docs/guidelines/PINO-REDACTION-GUIDELINES.md: the category rows add up to 17 paths, the source expands to 22'
    ])
  })

  it('fails when a required document loses its markers', () => {
    const root = repository({ ...GOOD, 'docs/OBSERVABILITY-CONTRACT.md': '- 3 names\n' })
    assert.deepEqual(checkRepository(root).messages, [
      'docs/OBSERVABILITY-CONTRACT.md: carries no derived count'
    ])
  })

  it('fails when a required document is missing', () => {
    const rest = Object.fromEntries(
      Object.entries(GOOD).filter(([path]) => path !== 'docs/OBSERVABILITY-CONTRACT.md')
    )
    assert.deepEqual(checkRepository(repository(rest)).messages, [
      'docs/OBSERVABILITY-CONTRACT.md: is missing, and it states these counts'
    ])
  })

  it('fails when the guideline loses its category table, since the rows are what the check sums', () => {
    const root = repository({
      ...GOOD,
      'docs/guidelines/PINO-REDACTION-GUIDELINES.md': `${mark('paths', 17)} paths\n`
    })
    assert.deepEqual(checkRepository(root).messages, [
      'docs/guidelines/PINO-REDACTION-GUIDELINES.md: carries no category table'
    ])
  })

  it('reads a marker in a nested document and in the README', () => {
    const root = repository({
      ...GOOD,
      'README.md': mark('fields', 9),
      'docs/deep/note.md': mark('paths', 1)
    })
    assert.deepEqual(checkRepository(root).messages, [
      'README.md: states 9 for "fields", the source holds 3',
      'docs/deep/note.md: states 1 for "paths", the source holds 17'
    ])
  })
})

describe('the command', () => {
  const run = (root) => {
    const result = spawnSync(process.execPath, [SCRIPT, root], {
      ...CHILD_LIMITS,
      encoding: 'utf8'
    })
    if (result.error) throw result.error
    return result
  }

  it('exits 0 and says what it checked when every count agrees', () => {
    const result = run(repository(GOOD))
    assert.equal(result.status, 0)
    assert.match(result.stdout, /agree with the source/)
  })

  it('exits 1 and names the document when a count is stale', () => {
    const result = run(
      repository({ ...GOOD, 'docs/OBSERVABILITY-CONTRACT.md': `- ${mark('fields', 2)} names\n` })
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, /OBSERVABILITY-CONTRACT\.md: states 2 for "fields"/)
  })
})
