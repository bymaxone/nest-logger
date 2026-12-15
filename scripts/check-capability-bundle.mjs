#!/usr/bin/env node
// Gate: the built server bundle and its type declarations must not import `@bymax-one/nest-core`.
// The capability contract is restated locally, so a consumer that does not run core installs nothing
// for it. A comment may name the package; a quoted specifier that starts with its name may not,
// however it is reached (import, export-from, `require`, `import()`, a `createRequire` result under
// any name, a triple-slash `types` reference, or a name held in a variable first). A name built by
// concatenation is outside what a text gate can see.
// `./observability` imports core by design and is outside this gate.
//
// Usage: node scripts/check-capability-bundle.mjs   (after `pnpm build`)

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['dist/server/index.mjs', 'dist/server/index.d.ts']
const SPECIFIER = /(?:['"]|\(\s*`)@bymax-one\/nest-core[/'"`]/

/**
 * Whether a source text imports `@bymax-one/nest-core` in any of the forms the gate knows.
 *
 * @param {string} text - The text of a built file.
 * @returns {boolean} True when the text names the package where code, not a comment, would load it.
 */
export function importsNestCore(text) {
  return SPECIFIER.test(text)
}

/**
 * Whether Node was started on this file. Both sides are resolved to real paths, so a symlinked
 * spelling does not skip the run and exit 0.
 *
 * @returns {boolean} True when this file is the entry point.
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
  const offenders = FILES.filter((file) =>
    importsNestCore(readFileSync(resolve(ROOT, file), 'utf8'))
  )
  if (offenders.length > 0) {
    console.error(`imports @bymax-one/nest-core: ${offenders.join(', ')}`)
    process.exit(1)
  }
  console.log(`${FILES.join(', ')}: no @bymax-one/nest-core import`)
}
