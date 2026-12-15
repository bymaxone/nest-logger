/**
 * @fileoverview Fixtures for the capability bundle gate: each one is a way to load `@bymax-one/nest-core`
 * that the gate must refuse, and clean texts it must accept (the positive control that keeps "no import
 * found" from meaning "the gate reads nothing").
 * @layer scripts
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { importsNestCore } from './check-capability-bundle.mjs'

const CLEAN = [
  ['an import of another package', `import { Module } from '@nestjs/common'`],
  [
    'a comment naming the package',
    `// reads @bymax-one/nest-core at bootstrap\n/* @bymax-one/nest-core */`
  ],
  ['a string that is not a specifier', `const note = 'see @bymax-one/nest-core docs'`],
  ['a sibling package', `import x from '@bymax-one/nest-logger'`],
  ['a package that only starts with the name', `import x from '@bymax-one/nest-core-extra'`]
]

const REFUSED = [
  ['a name held in a variable', `const name = '@bymax-one/nest-core'; await import(name)`],
  ['a template literal call', 'load(`@bymax-one/nest-core/health`)'],
  ['a name in an array', `const deps = ['@bymax-one/nest-core']`],
  ['a static import', `import { BymaxCoreModule } from '@bymax-one/nest-core'`],
  ['a side-effect import', `import '@bymax-one/nest-core'`],
  ['a subpath import', `import { CapabilitiesService } from "@bymax-one/nest-core/capabilities"`],
  ['an export-from', `export * from '@bymax-one/nest-core/metrics'`],
  ['a require', `const core = require('@bymax-one/nest-core')`],
  ['a dynamic import', `const core = await import('@bymax-one/nest-core')`],
  ['a type import in a declaration', `type T = import('@bymax-one/nest-core').CapabilityEntry`],
  ['a triple-slash types reference', `/// <reference types="@bymax-one/nest-core" />`],
  ['a call on a created require', `createRequire(import.meta.url)('@bymax-one/nest-core')`],
  ['a call on a created require, spaced', `createRequire(url) ( "@bymax-one/nest-core/health" )`],
  [
    'a call on an alias of a created require',
    `const load = createRequire(import.meta.url); load('@bymax-one/nest-core')`
  ],
  ['a call on a created require held in a member', `this.req('@bymax-one/nest-core/health')`]
]

for (const [name, text] of CLEAN) {
  test(`${name} passes`, () => {
    assert.equal(importsNestCore(text), false)
  })
}

for (const [name, text] of REFUSED) {
  test(`${name} is refused`, () => {
    assert.equal(importsNestCore(text), true)
  })
}
