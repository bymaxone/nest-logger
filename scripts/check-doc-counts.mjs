#!/usr/bin/env node
/**
 * @fileoverview Fails when a count that the documentation states about the default redaction lists differs from the
 * count the source holds. A figure written by hand drifts: the list grew from 62 to 71 names and two documents kept
 * saying 62. Here the figure is derived from `src/server/constants/default-redact-paths.constants.ts` on every run.
 *
 *   node scripts/check-doc-counts.mjs [<repository root>]
 *
 * A count is written as `<!--derived:NAME-->71<!--/derived-->`. NAME is one of `fields` (the names in
 * `REDACT_COMMON_FIELDS`), `absolute` (the entries of `REDACT_ABSOLUTE_PATHS`) or `paths` (what the legacy strategy
 * expands them to: every name at the record root and at each wildcard depth up to `REDACT_MAX_DEPTH`, plus the absolute
 * paths). A table headed `| Category` is also summed: its rows must add up to the same totals, so a row that
 * was left behind when a name was added fails too. The two documents that state the counts must keep their markers,
 * so deleting one cannot turn the check off. Plain Node; it reads the TypeScript syntax tree rather than importing the
 * constants. Exit status: 0 every count agrees, 1 otherwise.
 * @layer scripts
 */

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

const CONSTANTS = 'src/server/constants/default-redact-paths.constants.ts'

/** The documents that state these counts: each must carry at least one marker. */
const REQUIRED = ['docs/OBSERVABILITY-CONTRACT.md', 'docs/guidelines/PINO-REDACTION-GUIDELINES.md']

/** The document whose category table the rows are summed from: it must keep that table. */
const REQUIRES_TABLE = 'docs/guidelines/PINO-REDACTION-GUIDELINES.md'

/**
 * Every tag that looks like a derived-count tag, well formed or not. Anything this matches that is not exactly an
 * opening or a closing tag is reported, so a near miss can never be skipped silently.
 */
const TAG = /<!--\s*\/?\s*derived[^>]*(?:>|$)/gi
const OPENING = /^<!--derived:([a-z]+)-->$/
const CLOSING = '<!--/derived-->'

/**
 * Reads every derived count in a document by pairing each opening tag with the closing tag that follows it. The figure
 * is whatever lies between the two, so a figure with spaces, a newline or a tag in it is read and compared like any other.
 *
 * @param text - The document.
 * @returns The counts found, and a sentence for each tag that does not pair.
 */
export function parseMarkers(text) {
  const found = []
  const malformed = []
  let open = null
  for (const match of text.matchAll(TAG)) {
    const tag = match[0]
    if (tag === CLOSING) {
      if (open === null) malformed.push('a closing tag has no opening tag')
      else found.push({ name: open.name, figure: text.slice(open.end, match.index) })
      open = null
      continue
    }
    const opening = OPENING.exec(tag)
    if (opening === null) {
      malformed.push(`a derived tag is malformed: ${tag.slice(0, 40)}`)
      continue
    }
    if (open !== null) malformed.push(`the "${open.name}" count is not closed`)
    open = { name: opening[1], end: match.index + tag.length }
  }
  if (open !== null) malformed.push(`the "${open.name}" count is not closed`)
  return { found, malformed }
}

/**
 * The counts the source holds.
 *
 * @param text - The source of the constants file.
 * @returns The number of names, of absolute paths, and the paths the legacy strategy expands them to.
 */
export function derive(text) {
  const ts = require('typescript')
  const source = ts.createSourceFile('constants.ts', text, ts.ScriptTarget.Latest, true)
  const initializers = new Map()
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer)
        initializers.set(declaration.name.text, declaration.initializer)
    }
  }
  const listLength = (name) => {
    let node = initializers.get(name)
    while (node && (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)))
      node = node.expression
    if (!node || !ts.isArrayLiteralExpression(node))
      throw new Error(`${name} is not an array literal in ${CONSTANTS}`)
    if (!node.elements.every((element) => ts.isStringLiteralLike(element)))
      throw new Error(`${name} holds an element that is not a string literal`)
    return node.elements.length
  }
  let depth = initializers.get('REDACT_MAX_DEPTH')
  while (depth && ts.isAsExpression(depth)) depth = depth.expression
  if (!depth || !ts.isNumericLiteral(depth))
    throw new Error(`REDACT_MAX_DEPTH is not a number literal`)
  const fields = listLength('REDACT_COMMON_FIELDS')
  const absolute = listLength('REDACT_ABSOLUTE_PATHS')
  return { fields, absolute, paths: fields * (Number(depth.text) + 1) + absolute }
}

/**
 * Every problem one document has: a marker whose figure differs from the source, an unknown marker, and a category
 * table whose rows do not add up.
 *
 * @param text - The document.
 * @param counts - What {@link derive} returned.
 * @returns The problems, as sentences; empty when the document agrees.
 */
export function checkDocument(text, counts) {
  const problems = []
  const known = new Map(Object.entries(counts))
  const { found, malformed } = parseMarkers(text)
  problems.push(...malformed)
  for (const { name, figure } of found) {
    const held = known.get(name)
    if (held === undefined) problems.push(`unknown derived count "${name}"`)
    else if (figure !== String(held))
      problems.push(`states ${figure} for "${name}", the source holds ${held}`)
  }
  const markers = found.length
  const lines = text.split('\n')
  const header = lines.findIndex(
    (line) => line.startsWith('| Category') && line.includes('Generated paths')
  )
  const table = header >= 0
  if (table) {
    let names = 0
    let paths = 0
    for (const line of lines.slice(header + 2)) {
      if (!line.startsWith('|')) break
      const cells = line.split('|').map((cell) => cell.trim())
      if (cells[1].startsWith('**')) break
      const generated = Number(cells.at(-2))
      if (cells.at(-3) === '—') {
        paths += generated
        continue
      }
      names += Number(/^\d+/.exec(cells[2])?.[0])
      paths += generated
    }
    if (Number.isNaN(names) || Number.isNaN(paths))
      problems.push('a category row has no number where the count or the generated paths belong')
    else if (names !== counts.fields)
      problems.push(`the category rows add up to ${names} names, the source holds ${counts.fields}`)
    if (!Number.isNaN(paths) && paths !== counts.paths)
      problems.push(
        `the category rows add up to ${paths} paths, the source expands to ${counts.paths}`
      )
  }
  return { problems, markers, table }
}

/** The markdown files under `dir`, as paths relative to `root`. */
function markdownFiles(root, dir) {
  const found = []
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...markdownFiles(root, path))
    else if (entry.name.endsWith('.md')) found.push(path)
  }
  return found
}

/**
 * Checks every document of a repository.
 *
 * @param root - The repository root.
 * @returns Whether every count agrees, and the lines to print.
 */
export function checkRepository(root) {
  const counts = derive(readFileSync(join(root, CONSTANTS), 'utf8'))
  const messages = []
  const files = [...new Set([...markdownFiles(root, 'docs'), 'README.md'])].sort()
  for (const file of files) {
    if (!existsSync(join(root, file))) continue
    const { problems, markers, table } = checkDocument(
      readFileSync(join(root, file), 'utf8'),
      counts
    )
    for (const problem of problems) messages.push(`${relative(root, join(root, file))}: ${problem}`)
    if (!table && file === REQUIRES_TABLE) messages.push(`${file}: carries no category table`)
    if (markers === 0 && REQUIRED.includes(file)) messages.push(`${file}: carries no derived count`)
  }
  for (const file of REQUIRED)
    if (!existsSync(join(root, file)))
      messages.push(`${file}: is missing, and it states these counts`)
  if (messages.length > 0) return { ok: false, messages }
  return {
    ok: true,
    messages: [
      `Documented redaction counts agree with the source: ${counts.fields} names, ${counts.paths} paths.`
    ]
  }
}

/**
 * Whether Node was started on this file. Both sides are resolved to real paths: a symlinked
 * spelling that compared unequal would skip the run and still exit 0.
 */
function isEntryPoint() {
  const entry = process.argv[1]
  return (
    entry !== undefined &&
    existsSync(entry) &&
    realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  )
}

if (isEntryPoint()) {
  const { ok, messages } = checkRepository(resolve(process.argv[2] ?? '.'))
  for (const message of messages) (ok ? console.log : console.error)(message)
  process.exitCode = ok ? 0 : 1
}
