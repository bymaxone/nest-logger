#!/usr/bin/env node
// Gate: the built server bundle and its type declarations must not import `@bymax-one/nest-core`.
// The capability contract is restated locally, so a consumer that does not run core installs nothing
// for it. A comment may name the package; an import, an export-from, a require or a dynamic import
// of it may not. `./observability` imports core by design and is outside this gate.
//
// Usage: node scripts/check-capability-bundle.mjs   (after `pnpm build`)

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['dist/server/index.mjs', 'dist/server/index.d.ts']
const SPECIFIER =
  /(?:\bfrom|\brequire\s*\(|\bimport\s*\(|\bimport)\s*['"]@bymax-one\/nest-core[/'"]/

const offenders = FILES.filter((file) => SPECIFIER.test(readFileSync(resolve(ROOT, file), 'utf8')))

if (offenders.length > 0) {
  console.error(`imports @bymax-one/nest-core: ${offenders.join(', ')}`)
  process.exit(1)
}
console.log(`${FILES.join(', ')}: no @bymax-one/nest-core import`)
