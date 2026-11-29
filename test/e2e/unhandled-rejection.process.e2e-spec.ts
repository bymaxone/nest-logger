/**
 * Counts the rejections the library leaves to the process, in a Node process of its own. Inside
 * Jest a spec's `process` is the sandbox object, so `process.on('unhandledRejection')` there never
 * fires: a check written with it passes whatever the library does, and a rejection it misses fails
 * a case only through Jest's own report. A child process hears every one, and this spec asserts
 * the count for each case. It starts real processes, so it runs here and not in the unit suite,
 * where `unhandled-rejection.scenarios.spec.ts` runs the same cases in the Jest process.
 *
 * Layer: e2e tests. The cases are bundled with tsup and run by the child.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SCENARIOS } from '../../src/server/__tests__/unhandled-rejection.scenarios'

const ROOT = join(__dirname, '..', '..')
const ENTRY = join(ROOT, 'src', 'server', '__tests__', 'unhandled-rejection.scenarios.ts')

/** What the child does: runs each case, lets the event loop run, and counts what it heard. */
const SCRIPT = `
require('reflect-metadata')
process.stderr.write = () => true
const { SCENARIOS, settle } = require(process.argv[2])
let heard = 0
process.on('unhandledRejection', () => { heard += 1 })
async function main() {
  const counts = {}
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    const before = heard
    let threw
    try {
      await scenario()
    } catch (error) {
      threw = 'threw: ' + String(error && error.message)
    }
    await settle()
    counts[name] = threw === undefined ? heard - before : threw
  }
  process.stdout.write(JSON.stringify(counts))
}
main()
`

describe('Logger E2E — the rejections the library leaves to the process', () => {
  let directory: string

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'nest-logger-unhandled-'))
  })

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  /**
   * Given every case in which the library takes a rejection nobody else reads
   * When each runs in a process of its own and the event loop is let run
   * Then the process hears no unhandled rejection from any of them
   */
  it('is none, counted by a process of its own for each case', () => {
    const built = spawnSync(
      join(ROOT, 'node_modules', '.bin', 'tsup'),
      [ENTRY, '--no-config', '--format', 'cjs', '--out-dir', directory, '--silent'],
      { cwd: ROOT, encoding: 'utf8' }
    )
    expect(built.status).toBe(0)
    const script = join(directory, 'run.cjs')
    writeFileSync(script, SCRIPT)

    const run = spawnSync(
      process.execPath,
      [script, join(directory, 'unhandled-rejection.scenarios.cjs')],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, NODE_PATH: join(ROOT, 'node_modules') }
      }
    )

    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout)).toEqual(
      Object.fromEntries(Object.keys(SCENARIOS).map((name) => [name, 0]))
    )
  })
})
