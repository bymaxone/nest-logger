#!/usr/bin/env node
/**
 * @fileoverview Completeness gate for `docs/lint-exceptions.md`: every `obj[key]` access that
 * `security/detect-object-injection` reports in `src` has a row in the table, and every row has a report.
 * @layer scripts
 *
 * The rule is off for the library sources, so ESLint no longer says when a new access appears. This gate runs
 * ESLint through its API over `src` with the rule switched on, and compares what it reports with the rows
 * of the table, by file and line. A report without a row is an access nobody reviewed; a row without a report
 * is a guard that describes code which is no longer there. Spec files are left out: the rule was never off
 * for the tests' own accesses, and the table lists library code only.
 *
 * Usage: node scripts/check-lint-exceptions.mjs [--root <dir>]
 *   --root  repository root (default: the current directory)
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

/** The rule the table documents. */
export const RULE = 'security/detect-object-injection'

/** The document that carries the table, relative to the repository root. */
export const DOCUMENT = 'docs/lint-exceptions.md'

/** A table row: the path from the repository root and the line, in backticks, then an optional count of reports on that line. */
const ROW = /^\|\s*`([^`:]+):(\d+)`(?:\s*\((\d+)\))?\s*\|/

/** The heading that opens the section of the rule, and the one that ends it. */
const SECTION_START = `## \`${RULE}\``

/**
 * Reads the rows of the rule's table.
 *
 * @param {string} text The text of the document.
 * @returns {Map<string, number>} The number of reports each `path:line` is documented to have, with the path relative to the repository root.
 */
export function rowsOf(text) {
  const start = text.indexOf(SECTION_START)
  if (start === -1) throw new Error(`${DOCUMENT} has no section "${SECTION_START}"`)
  const next = text.indexOf('\n## ', start + 1)
  const section = text.slice(start, next === -1 ? undefined : next)
  const rows = new Map()
  for (const line of section.split('\n')) {
    const match = ROW.exec(line)
    if (match === null) continue
    const key = `${match[1]}:${match[2]}`
    if (rows.has(key)) throw new Error(`${DOCUMENT} lists ${key} twice`)
    const count = match[3] === undefined ? 1 : Number(match[3])
    if (count < 1) throw new Error(`${DOCUMENT} counts no report for ${key}`)
    rows.set(key, count)
  }
  if (rows.size === 0) throw new Error(`${DOCUMENT} has no rows under "${SECTION_START}"`)
  return rows
}

/**
 * Compares the reports with the rows.
 *
 * @param {Map<string, number>} reported The number of reports at each `path:line`.
 * @param {Map<string, number>} documented The number of reports each row documents.
 * @returns {string[]} One message per line where the two differ, in file and line order.
 */
export function differences(reported, documented) {
  const problems = []
  const keys = new Set([...reported.keys(), ...documented.keys()])
  const order = (key) => {
    const at = key.lastIndexOf(':')
    return [key.slice(0, at), Number(key.slice(at + 1))]
  }
  const sorted = [...keys].sort((a, b) => {
    const [fileA, lineA] = order(a)
    const [fileB, lineB] = order(b)
    return fileA === fileB ? lineA - lineB : fileA < fileB ? -1 : 1
  })
  for (const key of sorted) {
    const found = reported.get(key) ?? 0
    const listed = documented.get(key) ?? 0
    if (found === listed) continue
    problems.push(
      listed === 0
        ? `${key}: ${String(found)} access(es) reported and no row in ${DOCUMENT}`
        : found === 0
          ? `${key}: a row in ${DOCUMENT} and no access reported there`
          : `${key}: ${String(found)} reported and ${String(listed)} in the row of ${DOCUMENT}`
    )
  }
  return problems
}

/**
 * Runs ESLint over `src` with the rule on and counts what it reports.
 *
 * @param {string} root The repository root.
 * @returns {Promise<Map<string, number>>} The number of reports at each `path:line`, with the path relative to the root.
 */
export async function reportsOf(root) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfig: {
      files: ['src/**/*.ts'],
      ignores: ['**/*.spec.ts'],
      rules: { [RULE]: 'error' }
    }
  })
  const reported = new Map()
  for (const result of await eslint.lintFiles(['src/**/*.ts'])) {
    const path = result.filePath.slice(root.length + 1)
    if (path.endsWith('.spec.ts')) continue
    for (const message of result.messages) {
      if (message.ruleId === null && message.fatal === true) {
        throw new Error(`${path}:${String(message.line)}: ${message.message}`)
      }
      if (message.ruleId !== RULE) continue
      const key = `${path}:${String(message.line)}`
      reported.set(key, (reported.get(key) ?? 0) + 1)
    }
  }
  return reported
}

/**
 * Reads `--name value` from the arguments, or returns the fallback.
 *
 * @param {string} name The option name.
 * @param {string} fallback Used when the option is absent.
 * @returns {string} The option's value or the fallback.
 */
function option(name, fallback) {
  const index = process.argv.indexOf(name)
  if (index === -1) return fallback
  const value = process.argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    console.error(`${name} needs a value.`)
    process.exit(2)
  }
  return value
}

/** Runs the gate and sets a non-zero exit code when the table and the reports differ. */
async function main() {
  const root = realpathSync(resolve(option('--root', process.cwd())))
  const documented = rowsOf(readFileSync(join(root, DOCUMENT), 'utf8'))
  const problems = differences(await reportsOf(root), documented)
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem)
    // Not `process.exit`: where stderr is a pipe written asynchronously (on macOS, measured), exiting
    // at once can cut the list short. Setting the code lets Node finish writing first.
    console.error(`\n${String(problems.length)} difference(s) between ${DOCUMENT} and ${RULE}.`)
    process.exitCode = 1
    return
  }
  console.log(`${DOCUMENT} lists every access ${RULE} reports in src, and only those.`)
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

if (isEntryPoint()) await main()
