/**
 * @fileoverview Tests that each local script with an entry guard still runs when its path goes through a
 * symlink: a run that is skipped exits 0 and prints nothing, which a gate reads as a pass.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

// A git hook exports GIT_DIR, GIT_INDEX_FILE and others. Left set, the fixtures' git commands would write to
// that repository instead of the temporary one.
for (const name of Object.keys(process.env))
  if (name.startsWith('GIT_')) Reflect.deleteProperty(process.env, name)

const SCRIPTS = fileURLToPath(new URL('.', import.meta.url))
const REPOSITORY = join(SCRIPTS, '..')
const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A throwaway directory holding `linked`, a symlink to this repository's `scripts/`. */
function linked() {
  const root = mkdtempSync(join(tmpdir(), 'entry-guard-'))
  roots.push(root)
  symlinkSync(SCRIPTS, join(root, 'linked'), 'dir')
  return root
}

/** Runs the script through the symlink, from `cwd`. */
function runLinked(root, script, args, cwd) {
  return spawnSync(process.execPath, [join(root, 'linked', script), ...args], {
    cwd,
    encoding: 'utf8'
  })
}

describe('a script started through a symlinked path', () => {
  it('check-spec-headers prints its verdict on this repository', () => {
    const result = runLinked(linked(), 'check-spec-headers.mjs', [], REPOSITORY)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Every spec file opens with a purpose and layer header/)
  })

  it('check-have-property-path fails on a planted dotted path', () => {
    const root = linked()
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'a.spec.ts'), "x.toHaveProperty('a.b')\n")
    spawnSync('git', ['init', '-q'], { cwd: root })
    spawnSync('git', ['add', 'src'], { cwd: root })
    const result = runLinked(root, 'check-have-property-path.mjs', ['--root', root], root)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /reads a path/)
  })

  it('check-api-surface fails in a directory with no package.json', () => {
    const root = linked()
    const result = runLinked(root, 'check-api-surface.mjs', [], root)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /package\.json/)
  })

  it('generate-glyph-letters prints the generated table', () => {
    const result = runLinked(linked(), 'generate-glyph-letters.mjs', ['--print'], REPOSITORY)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /export const GLYPH_LETTER_RUNS/)
  })
})
