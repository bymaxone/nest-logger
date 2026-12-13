#!/usr/bin/env node
/**
 * @fileoverview Read-only gate for the `./admin` subpath.
 * @layer scripts
 *
 * The log query surface must never write to the store. A comment saying "GET only" is an assertion
 * nobody re-checks after the third edit, so this turns it into a build failure. The rules read the
 * TypeScript syntax tree of every non-spec source file under `src/admin`, so quoting, layout and
 * comments do not matter; parentheses and the `as`, `satisfies`, `!` and `<T>` wrappers around an
 * expression are looked through.
 *
 *   1. The store is reached from `services/store-client.ts` and nowhere else: the global `fetch`
 *      identifier fails in another file, and so does a `fetch` member (the injected function) outside
 *      `config/` and `interfaces/`, where it is only declared and validated.
 *   2. Every call of `fetch`, `.fetch` or `.send` passes an object literal as its second argument, with
 *      no spread, no computed key, keys among `method`, `redirect`, `headers` and `signal` only,
 *      `method` exactly the literal `'GET'` and `redirect`, where written, exactly `'error'`. The one exception is the client's own forwarding wrapper, which
 *      passes the `init` it was given to the global `fetch` as a plain identifier; that `init` is the
 *      object literal checked at the `.send` call. A `method` key written anywhere else must be `'GET'`
 *      too (but for the logged request's method, read through a `text(...)` call in
 *      `utils/log-entry.util.ts`, in an object that is no argument of a call), and an assignment to a `method` member fails, however the member is spelled.
 *   3. A string or template literal that mentions `/loki/` or `/api/` must be, once its static text is
 *      read, exactly one of the constant read paths. No push, delete, ruler or admin path can be
 *      named. A template with a substitution cannot be read and fails if it mentions one.
 *   4. A string literal naming a write verb (`POST`, `PUT`, `PATCH`, `DELETE`) fails.
 *   5. An element access with a computed name fails on the global object, `process` and `Reflect`
 *      (`globalThis[name]`), and a bare reference to `globalThis`, `global`, `self` or `window` that is
 *      not the owner of a member access fails, so a name cannot be assembled at runtime or aliased.
 *      A literal name is judged like a member access.
 *   6. These fail wherever they appear: `eval`, `Function`, `Proxy`, `createRequire`, `Reflect.apply`,
 *      `Reflect.construct`, `Reflect.set`, `Object.assign`, `Object.defineProperty`,
 *      `process.getBuiltinModule`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`.
 *   7. The subpath must not bring a transport in as a value: `http`, `https`, `http2`, `net`, `tls`,
 *      `dgram`, `undici`, `child_process`, `cluster`, `module`, `vm`, `worker_threads` (with or without
 *      `node:`). No `import` that is not `import type`, no `export ... from`, no `import x = require()`,
 *      no `require` or `import()` of one, and no `require` or `import()` of a name that is not a string
 *      literal.
 *
 * The gate reads syntax, not types: it refuses what it cannot read instead of guessing. It is a
 * tripwire for the routes it lists, not a proof; what keeps a write out is that the one client sends a
 * literal GET to constant paths.
 *
 * Run as `pnpm check:admin-readonly`, optionally with a directory to read instead of `src/admin`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

export const ALLOWED_PATHS = new Set([
  '/loki/api/v1/query_range',
  '/loki/api/v1/query',
  '/loki/api/v1/labels',
  '/loki/api/v1/label/service_name/values',
  '/loki/api/v1/label/level/values'
])
const CLIENT_FILE = 'services/store-client.ts'
/** The one file that names the HTTP method of a LOGGED request, as a member of a returned entry. */
const ENTRY_FILE = 'utils/log-entry.util.ts'
const INIT_KEYS = new Set(['method', 'redirect', 'headers', 'signal'])
/** The keys whose value the gate reads, so a shorthand hides it. */
const LITERAL_KEYS = new Set(['method', 'redirect'])
const WRITE_VERBS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const TRANSPORTS = new Set([
  'http',
  'https',
  'http2',
  'net',
  'tls',
  'dgram',
  'undici',
  'child_process',
  'cluster',
  'module',
  'vm',
  'worker_threads'
])
const FORBIDDEN_NAMES = new Set([
  'eval',
  'Function',
  'Proxy',
  'createRequire',
  'getBuiltinModule',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'sendBeacon'
])
const FORBIDDEN_MEMBERS = new Map([
  ['Reflect', new Set(['apply', 'construct', 'set'])],
  ['Object', new Set(['assign', 'defineProperty', 'defineProperties'])]
])

const GLOBALS = new Set(['globalThis', 'global', 'self', 'window'])
const isTransport = (name) => TRANSPORTS.has(name.replace(/^node:/, ''))

/** Strips the wrappers that do not change what an expression evaluates to. */
function unwrap(node) {
  let current = node
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression
  }
  return current
}

const isStringy = (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)

/** True for `redirect: 'error'`, the one redirect mode a read may ask for. */
function isErrorRedirect(prop) {
  if (!ts.isPropertyAssignment(prop)) return false
  const value = unwrap(prop.initializer)
  return isStringy(value) && value.text === 'error'
}

/** The name a property key spells, or `undefined` when it is computed from something unreadable. */
function keyName(name) {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text
  }
  if (ts.isComputedPropertyName(name)) {
    const inner = unwrap(name.expression)
    return isStringy(inner) ? inner.text : undefined
  }
  return name.text
}

/**
 * Checks one source text.
 *
 * @param {string} text - The file content.
 * @param {string} rel - The path relative to the admin directory, with `/` separators.
 * @returns {string[]} One line per violation.
 */
export function checkSource(text, rel) {
  const file = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const isClient = rel === CLIENT_FILE
  const mayDeclareFetch = rel.startsWith('config/') || rel.startsWith('interfaces/')
  const found = []
  const fail = (node, why) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
    found.push(`${rel}:${line + 1}: ${why}`)
  }
  const inspectInit = (call, init) => {
    if (init === undefined || !ts.isObjectLiteralExpression(unwrap(init))) {
      fail(call, 'the request init must be an object literal')
      return
    }
    for (const prop of unwrap(init).properties) {
      if (ts.isSpreadAssignment(prop)) {
        fail(prop, 'a spread in the request init hides what it carries')
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        if (!INIT_KEYS.has(prop.name.text) || LITERAL_KEYS.has(prop.name.text)) {
          fail(prop, `the request init key "${prop.name.text}" is not allowed`)
        }
      } else if (ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop)) {
        const name = keyName(prop.name)
        if (name === undefined || !INIT_KEYS.has(name)) {
          fail(prop, 'the request init holds a key that is not method, redirect, headers or signal')
        } else if (name === 'redirect' && !isErrorRedirect(prop)) {
          fail(prop, "a redirect that is not the literal 'error'")
        }
      } else {
        fail(prop, 'the request init holds a member the gate cannot read')
      }
    }
  }

  const visit = (node) => {
    // Rule 7: transports.
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const typeOnly = clause !== undefined && clause.isTypeOnly
      if (!typeOnly && isTransport(node.moduleSpecifier.text)) {
        fail(node, `a value import of ${node.moduleSpecifier.text}`)
      }
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      !node.isTypeOnly &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      isTransport(node.moduleSpecifier.text)
    ) {
      fail(node, `a re-export from ${node.moduleSpecifier.text}`)
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const target = node.moduleReference.expression
      if (!isStringy(target) || isTransport(target.text)) fail(node, 'an import = require()')
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require'
      if (isRequire || callee.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0] === undefined ? undefined : unwrap(node.arguments[0])
        if (arg === undefined || !isStringy(arg))
          fail(node, 'a require or import() of a name the gate cannot read')
        else if (isTransport(arg.text)) fail(node, `a require or import() of ${arg.text}`)
      }
      // Rule 2: every request call.
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ts.isElementAccessExpression(callee) && isStringy(unwrap(callee.argumentExpression))
            ? unwrap(callee.argumentExpression).text
            : undefined
      const forwarding =
        isClient &&
        ts.isIdentifier(callee) &&
        callee.text === 'fetch' &&
        node.arguments.length === 2 &&
        node.arguments.every((a) => ts.isIdentifier(a))
      if ((name === 'fetch' || name === 'send') && !forwarding) inspectInit(node, node.arguments[1])
    }
    // Rule 1, 5, 6: names and members.
    if (ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node.parent)) {
      if (FORBIDDEN_NAMES.has(node.text) && !ts.isPropertyAssignment(node.parent)) {
        fail(node, `the name ${node.text} is not allowed`)
      }
      if (
        node.text === 'fetch' &&
        !isClient &&
        !(ts.isPropertyAssignment(node.parent) || ts.isPropertySignature(node.parent)) &&
        !(mayDeclareFetch && node.parent.name === node)
      ) {
        fail(node, 'fetch outside the store client')
      }
      if (GLOBALS.has(node.text) && !ts.isPropertyAssignment(node.parent)) {
        fail(node, `a bare reference to ${node.text}`)
      }
    }
    if (ts.isPropertyAccessExpression(node)) {
      const member = node.name.text
      if (FORBIDDEN_NAMES.has(member)) fail(node, `the member ${member} is not allowed`)
      if (member === 'fetch' && !isClient && !mayDeclareFetch)
        fail(node, 'fetch outside the store client')
      const owner = unwrap(node.expression)
      if (ts.isIdentifier(owner) && FORBIDDEN_MEMBERS.get(owner.text)?.has(member)) {
        fail(node, `${owner.text}.${member} is not allowed`)
      }
    }
    if (ts.isElementAccessExpression(node)) {
      const arg = unwrap(node.argumentExpression)
      const owner = unwrap(node.expression)
      const sensitive =
        ts.isIdentifier(owner) &&
        (GLOBALS.has(owner.text) || owner.text === 'process' || owner.text === 'Reflect')
      if (!isStringy(arg)) {
        if (sensitive) fail(node, 'an element access with a computed name on a global')
      } else {
        if (FORBIDDEN_NAMES.has(arg.text)) fail(node, `the member ${arg.text} is not allowed`)
        if (arg.text === 'fetch' && !isClient && !mayDeclareFetch)
          fail(node, 'fetch outside the store client')
        if (ts.isIdentifier(owner) && FORBIDDEN_MEMBERS.get(owner.text)?.has(arg.text)) {
          fail(node, `${owner.text}.${arg.text} is not allowed`)
        }
      }
    }
    // Rule 2: a `method` key and assignments to a `method` member.
    if (ts.isPropertyAssignment(node) && keyName(node.name) === 'method') {
      const value = unwrap(node.initializer)
      // Read from a line through a call, in the entry mapper only: not a request.
      const isLogged =
        rel === ENTRY_FILE &&
        ts.isCallExpression(value) &&
        ts.isIdentifier(value.expression) &&
        value.expression.text === 'text' &&
        !ts.isCallExpression(node.parent.parent)
      if (!isLogged && (!isStringy(value) || value.text !== 'GET'))
        fail(node, 'a method key that is not the literal GET')
    }
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'method') {
      fail(node, 'a method key that is not the literal GET')
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      const left = unwrap(node.left)
      const written = ts.isPropertyAccessExpression(left)
        ? left.name.text
        : ts.isElementAccessExpression(left) && isStringy(unwrap(left.argumentExpression))
          ? unwrap(left.argumentExpression).text
          : undefined
      if (written === 'method') fail(node, 'an assignment to a method member')
    }
    // Rules 3 and 4: literals.
    if (isStringy(node) || ts.isTemplateExpression(node)) {
      const parts = ts.isTemplateExpression(node)
        ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)]
        : [node.text]
      const joined = parts.join('')
      if (joined.includes('/loki/') || joined.includes('/api/')) {
        const exact = !ts.isTemplateExpression(node) && ALLOWED_PATHS.has(node.text)
        if (!exact) fail(node, 'a literal naming a store path that is not one of the read paths')
      }
      if (
        isStringy(node) &&
        WRITE_VERBS.has(node.text.toUpperCase()) &&
        node.text === node.text.toUpperCase()
      ) {
        fail(node, `the write verb ${node.text}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/** Every non-spec, non-test-support `.ts` file under a directory. */
export function listSources(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listSources(path))
    else if (
      /\.ts$/.test(entry.name) &&
      !/\.(spec|test)\.ts$/.test(entry.name) &&
      entry.name !== 'test-support.ts'
    ) {
      out.push(path)
    }
  }
  return out
}

/** Runs the gate over a directory and returns the violations. */
export function checkDirectory(dir) {
  return listSources(dir).flatMap((path) =>
    checkSource(readFileSync(path, 'utf8'), relative(dir, path).split('\\').join('/'))
  )
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const dir = process.argv[2] ? resolve(process.argv[2]) : join(root, 'src', 'admin')
  const violations = checkDirectory(dir)
  if (violations.length > 0) {
    console.error(
      `check-admin-readonly: ${violations.length} violation(s)\n${violations.join('\n')}`
    )
    process.exit(1)
  }
  console.log('check-admin-readonly: the admin subpath only reads')
}
