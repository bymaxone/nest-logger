#!/usr/bin/env node
// Gate: the built `./browser` bundle must run in a page. It may import nothing and name nothing
// that only Node has. A page that bundles it must not need a polyfill or a build error to do so.
//
// Usage: node scripts/check-browser-bundle.mjs   (after `pnpm build`)

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist/browser/index.mjs')

const FORBIDDEN = [
  [/\bimport\s*[({"'\w{*]/, 'an import'],
  [/\brequire\s*\(/, 'require('],
  [/\bnode:/, 'a node: specifier'],
  [/\bprocess\./, 'process'],
  [/\bBuffer\b/, 'Buffer'],
  [/\b__dirname\b|\b__filename\b/, '__dirname or __filename'],
  [/\bnest-core\b|@nestjs\//, 'a NestJS reference']
]

const source = readFileSync(FILE, 'utf8')
const found = FORBIDDEN.filter(([pattern]) => pattern.test(source)).map(([, name]) => name)

if (found.length > 0) {
  console.error(`dist/browser/index.mjs is not browser-only: ${found.join(', ')}`)
  process.exit(1)
}
console.log('dist/browser/index.mjs: no import, no Node name')
