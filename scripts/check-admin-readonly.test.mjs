/**
 * @fileoverview Fixtures for the admin read-only gate: each one is a way to write to the store that the
 * gate must refuse, and a clean file it must accept (the positive control that keeps "zero violations"
 * from meaning "the gate reads nothing").
 * @layer scripts
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { checkDirectory, checkSource } from './check-admin-readonly.mjs'

const CLIENT = 'services/store-client.ts'
const OTHER = 'services/other.ts'

const CLEAN = `
import type { LogQueryFetch } from '../interfaces/admin-options.interface'
export async function read(send: LogQueryFetch, base: string, path: string, signal: AbortSignal) {
  return send(\`\${base}\${path}?x=1\`, { method: 'GET', redirect: 'error', headers: {}, signal })
}
const PATHS = [
  '/loki/api/v1/query_range',
  '/loki/api/v1/query',
  '/loki/api/v1/labels',
  '/loki/api/v1/label/service_name/values',
  '/loki/api/v1/label/level/values'
]
const fallback = (url: string, init: RequestInit) => fetch(url, init)
`

test('a clean client passes', () => {
  assert.deepEqual(checkSource(CLEAN, CLIENT), [])
})

test('the real subpath passes', () => {
  assert.deepEqual(checkDirectory(new URL('../src/admin', import.meta.url).pathname), [])
})

const REFUSED = [
  ['a POST method', `send(url, { method: 'POST', headers: {}, signal })`],
  ['a quoted method key', `send(url, { 'method': 'DELETE', headers: {}, signal })`],
  ['a template method key', `send(url, { ['method']: 'PUT', headers: {}, signal })`],
  ['a method read from a variable', `send(url, { method: verb, headers: {}, signal })`],
  ['a shorthand method', `send(url, { method, headers: {}, signal })`],
  ['a lowercase get is not the literal GET', `send(url, { method: 'get', headers: {}, signal })`],
  ['a body in the init', `send(url, { method: 'GET', body: 'x', headers: {}, signal })`],
  ['a followed redirect', `send(url, { method: 'GET', redirect: 'follow', headers: {} })`],
  ['a redirect read from a variable', `send(url, { method: 'GET', redirect: how })`],
  ['a shorthand redirect', `send(url, { method: 'GET', redirect })`],
  ['a spread in the init', `send(url, { ...extra, method: 'GET' })`],
  ['an init that is not a literal', `send(url, init)`],
  ['no init', `send(url)`],
  [
    'init.method assigned later',
    `const init = { method: 'GET' }\ninit.method = 'POST'\nsend(url, init)`
  ],
  ['init["method"] assigned later', `const init = { method: 'GET' }\ninit['method'] = 'POST'`],
  ['a push path', `const p = '/loki/api/v1/push'`],
  ['a delete path', `const p = '/loki/api/admin/delete'`],
  ['a path of the query with a suffix', `const p = '/loki/api/v1/query_range/x'`],
  ['a template that names a path', 'const p = `${base}/loki/api/v1/push`'],
  ['a write verb', `const v = 'DELETE'`],
  ['eval', `eval('1')`],
  ['Function', `new Function('return 1')`],
  ['Proxy', `new Proxy({}, {})`],
  ['createRequire', `createRequire(import.meta.url)`],
  ['process.getBuiltinModule', `process.getBuiltinModule('node:http')`],
  ['process["getBuiltinModule"]', `process['getBuiltinModule']('node:http')`],
  ['Reflect.apply', `Reflect.apply(send, undefined, [])`],
  ['Object.assign on an init', `Object.assign(init, { method: 'POST' })`],
  ['a computed global access', `globalThis[name](url, { method: 'GET' })`],
  ['an alias of the global object', `const g = globalThis\ng.fetch`],
  ['a quoted fetch on the global', `globalThis['fetch'](url, { method: 'GET' })`],
  ['a value import of node:http', `import http from 'node:http'`],
  ['a value import of https', `import { request } from 'https'`],
  ['a re-export of net', `export * from 'node:net'`],
  ['an import = require of tls', `import tls = require('tls')`],
  ['a require of http2', `const h = require('http2')`],
  ['a dynamic import of undici', `await import('undici')`],
  ['a require of a name the gate cannot read', `require(name)`],
  ['an import() of a name the gate cannot read', `await import(name)`],
  ['XMLHttpRequest', `new XMLHttpRequest()`],
  ['sendBeacon', `navigator.sendBeacon(url)`]
]

for (const [name, body] of REFUSED) {
  test(`refuses ${name}`, () => {
    assert.notDeepEqual(checkSource(body, OTHER), [], body)
  })
}

test('refuses a computed fetch name inside the client too', () => {
  assert.notDeepEqual(checkSource(`globalThis[pick()](url, { method: 'GET' })`, CLIENT), [])
})

test('refuses a fetch call outside the client, and a fetch member outside config and interfaces', () => {
  assert.notDeepEqual(checkSource(`fetch(url, { method: 'GET' })`, OTHER), [])
  assert.notDeepEqual(checkSource(`options.fetch(url, { method: 'GET' })`, OTHER), [])
})

test('accepts the injected fetch being declared and validated in config and interfaces', () => {
  assert.deepEqual(checkSource(`export interface O { fetch?: F }`, 'interfaces/o.ts'), [])
  assert.deepEqual(
    checkSource(`if (typeof options.fetch !== 'function') throw new Error('x')`, 'config/r.ts'),
    []
  )
})

test('accepts a type-only import of a transport and a spec file name is not read', () => {
  assert.deepEqual(checkSource(`import type { Agent } from 'node:http'`, OTHER), [])
})

test('accepts ordinary computed access on data', () => {
  assert.deepEqual(checkSource(`const x = labels[name]; list[i] = 1`, OTHER), [])
})

test('the method of a logged request is allowed in the entry mapper, read through a call', () => {
  const entry = 'utils/log-entry.util.ts'
  assert.deepEqual(checkSource(`const e = { method: text(line.method) }`, entry), [])
  assert.notDeepEqual(checkSource(`const e = { method: text(line.method) }`, OTHER), [])
  assert.notDeepEqual(checkSource(`const e = { method: verb }`, entry), [])
  assert.notDeepEqual(checkSource(`const e = { method: 'POST' }`, entry), [])
  assert.notDeepEqual(checkSource(`send(url, { method: pick() })`, entry), [])
  assert.notDeepEqual(checkSource(`send(url, { method: text(verb) })`, entry), [])
})
