/**
 * @fileoverview Fixtures for the type gate of the `./admin` subpath: a clean project passes, and
 * each way the boundary types can be widened or bypassed fails with the reason.
 * @layer scripts
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'check-admin-types.mjs')

const PATHS = ['query', 'query_range', 'labels', 'label/service_name/values', 'label/level/values']
  .map((path) => `'/loki/api/v1/${path}'`)
  .join(' | ')
const CLEAN = {
  'src/admin/services/store-client.ts': `export type StorePath = ${PATHS}\nexport function get(path: StorePath): string {\n  return path\n}\n`,
  'src/admin/interfaces/admin-options.interface.ts': `export type LogQueryFetch = (url: string, init: { method: 'GET' }) => Promise<void>\n`
}

/** Writes a project of the given files and returns the gate's exit status and output. */
function run(files) {
  const dir = mkdtempSync(join(tmpdir(), 'admin-types-'))
  try {
    const all = {
      'tsconfig.json':
        '{"compilerOptions":{"strict":true,"noEmit":true,"target":"ES2022","module":"ESNext","moduleResolution":"Bundler","skipLibCheck":true},"include":["src"]}',
      ...files
    }
    for (const [name, text] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text)
    }
    const result = spawnSync(process.execPath, [GATE, dir], { encoding: 'utf8' })
    return { status: result.status, output: `${result.stdout}${result.stderr}` }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a project that reads the five paths with GET passes', () => {
  const result = run(CLEAN)
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /passed/)
})

test('another path in StorePath fails', () => {
  const result = run({
    ...CLEAN,
    'src/admin/services/store-client.ts': CLEAN['src/admin/services/store-client.ts'].replace(
      PATHS,
      `${PATHS} | '/loki/api/v1/push'`
    )
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /StorePath is not exactly/)
})

test('a StorePath member that is not a literal fails', () => {
  const result = run({
    ...CLEAN,
    'src/admin/services/store-client.ts': `export type StorePath = string\n`
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /not a string literal/)
})

test('a missing StorePath fails', () => {
  const result = run({ ...CLEAN, 'src/admin/services/store-client.ts': `export const x = 1\n` })
  assert.equal(result.status, 1)
  assert.match(result.output, /StorePath is missing/)
})

test('a fetch type that allows POST fails', () => {
  const result = run({
    ...CLEAN,
    'src/admin/interfaces/admin-options.interface.ts': `export type LogQueryFetch = (url: string, init: { method: 'GET' | 'POST' }) => Promise<void>\n`
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /init\.method is not the literal 'GET'/)
})

test('a fetch type with a method typed as string fails', () => {
  const result = run({
    ...CLEAN,
    'src/admin/interfaces/admin-options.interface.ts': `export type LogQueryFetch = (url: string, init: { method: string }) => Promise<void>\n`
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /init\.method is not the literal 'GET'/)
})

test('a missing LogQueryFetch fails', () => {
  const result = run({
    ...CLEAN,
    'src/admin/interfaces/admin-options.interface.ts': `export const y = 1\n`
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /LogQueryFetch is missing/)
})

test('passing a path the union does not name is a type error', () => {
  const result = run({
    ...CLEAN,
    'src/admin/services/use.ts': `import { get } from './store-client'\nget('/loki/api/v1/push')\n`
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /type error/)
})

test('passing a computed string as the path is a type error', () => {
  const result = run({
    ...CLEAN,
    'src/admin/services/use.ts': `import { get } from './store-client'\nexport function f(p: string) {\n  return get(p)\n}\n`
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /type error/)
})

test('spelling any fails', () => {
  const result = run({ ...CLEAN, 'src/admin/services/use.ts': `export const v: any = 1\n` })
  assert.equal(result.status, 1)
  assert.match(result.output, /spells "any"/)
})

test('reaching into a value of type any fails', () => {
  const result = run({
    ...CLEAN,
    'src/admin/services/use.ts': `export const w = JSON.parse('{}')\nexport const z = w.sendRequest()\n`
  })
  assert.equal(result.status, 1)
  assert.match(result.output, /is of type any and is reached into/)
})

test('a spec file is not judged', () => {
  const result = run({ ...CLEAN, 'src/admin/services/use.spec.ts': `export const v: any = 1\n` })
  assert.equal(result.status, 0, result.output)
})
