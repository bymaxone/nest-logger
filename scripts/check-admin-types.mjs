#!/usr/bin/env node
/**
 * @fileoverview Type-aware read-only gate for the `./admin` subpath.
 * @layer scripts
 *
 * `check-admin-readonly.mjs` reads syntax and refuses what it names. This gate reads types, which
 * turns the question around: the subpath reaches the store only through `StoreClient.get`, whose
 * `path` is the union `StorePath`, and through `LogQueryFetch`, whose `init.method` is the literal
 * `'GET'`. What the code can send is what those two types say.
 *
 * It builds a TypeScript program over the project's `tsconfig.json` and, for every non-spec file
 * under `src/admin`, fails when:
 *
 *   1. The program reports a type error in it. A path outside the union, or a `string` a caller
 *      computed, is such an error, so another endpoint cannot be passed to `get`.
 *   2. The code spells `any`, or reaches into an expression of type `any` (member access, element
 *      access, call): a value the checker cannot see into can be anything, including a transport.
 *   3. `StorePath`, declared in `services/store-client.ts`, is missing, is not a union of string
 *      literals, or is not exactly the read paths.
 *   4. `LogQueryFetch`, declared in `interfaces/admin-options.interface.ts`, is missing, or its
 *      `init.method` is anything but the literal `'GET'`.
 *
 * What it does not do: judge code outside `src/admin`, or a caller in plain JavaScript that ignores
 * the types. The end-to-end suite reads through a real store, which is the proof that does not
 * depend on a checker.
 *
 * Run as `pnpm check:admin-types`, optionally with a project directory to read instead of this one
 * (the tests do).
 */

import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PROJECT = process.argv[2] ? resolve(process.argv[2]) : ROOT

const CLIENT_FILE = join('src', 'admin', 'services', 'store-client.ts')
const OPTIONS_FILE = join('src', 'admin', 'interfaces', 'admin-options.interface.ts')
const READ_PATHS = [
  '/loki/api/v1/label/level/values',
  '/loki/api/v1/label/service_name/values',
  '/loki/api/v1/labels',
  '/loki/api/v1/query',
  '/loki/api/v1/query_range'
]

/**
 * @param file - An absolute path.
 * @returns Whether it is a production source file of the subpath.
 */
function isAdminSource(file) {
  const path = file.split(sep).join('/')
  return (
    path.includes('/src/admin/') && !path.endsWith('.spec.ts') && !path.endsWith('/test-support.ts')
  )
}

/**
 * @param node - A syntax node.
 * @returns Whether the checker should read it as an expression, not a type, import or export.
 */
function isReadable(node) {
  return !(
    (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) ||
    ts.isImportDeclaration(node) ||
    ts.isExportDeclaration(node)
  )
}

/**
 * @param node - A syntax node.
 * @returns Whether an `any`-typed `node` would be reached into.
 */
function isReachedInto(node) {
  const parent = node.parent
  return (
    (ts.isPropertyAccessExpression(parent) && parent.expression === node) ||
    (ts.isElementAccessExpression(parent) && parent.expression === node) ||
    ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node)
  )
}

/**
 * @param sourceFile - A source file of the subpath.
 * @param checker - The program's checker.
 * @returns The problems in it, as `file:line: reason`.
 */
function checkFile(sourceFile, checker) {
  const problems = []
  const where = (node) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart())
    return `${relative(PROJECT, sourceFile.fileName)}:${line + 1}`
  }
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      problems.push(`${where(node)}: spells "any"`)
    }
    if (!isReadable(node)) {
      return
    }
    if (ts.isIdentifier(node) || ts.isExpression(node)) {
      const type = checker.getTypeAtLocation(node)
      if (type.flags & ts.TypeFlags.Any && isReachedInto(node)) {
        problems.push(
          `${where(node)}: "${node.getText().slice(0, 40)}" is of type any and is reached into`
        )
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return problems
}

/**
 * @param program - The program.
 * @param file - A path relative to the project.
 * @param kind - Predicate for the declaration to find.
 * @param name - Its name.
 * @returns The declaration, or undefined.
 */
function findDeclaration(program, file, kind, name) {
  const source = program.getSourceFile(join(PROJECT, file))
  return source?.statements.find((statement) => kind(statement) && statement.name.text === name)
}

/**
 * @param program - The program.
 * @param checker - Its checker.
 * @returns The problems with the two types that bound what the subpath can send.
 */
function checkBoundaryTypes(program, checker) {
  const problems = []
  const alias = findDeclaration(program, CLIENT_FILE, ts.isTypeAliasDeclaration, 'StorePath')
  if (!alias) {
    problems.push(`${CLIENT_FILE}: the type StorePath is missing`)
  } else {
    const type = checker.getTypeAtLocation(alias.name)
    const members = type.isUnion() ? type.types : [type]
    const values = []
    for (const member of members) {
      if (member.isStringLiteral()) {
        values.push(member.value)
      } else {
        problems.push(`${CLIENT_FILE}: StorePath has a member that is not a string literal`)
      }
    }
    if (values.slice().sort().join('|') !== READ_PATHS.join('|')) {
      problems.push(`${CLIENT_FILE}: StorePath is not exactly ${READ_PATHS.join(', ')}`)
    }
  }
  const fetchAlias = findDeclaration(
    program,
    OPTIONS_FILE,
    ts.isTypeAliasDeclaration,
    'LogQueryFetch'
  )
  if (!fetchAlias) {
    problems.push(`${OPTIONS_FILE}: the type LogQueryFetch is missing`)
  } else {
    const type = checker.getTypeAtLocation(fetchAlias.name)
    const init = type.getCallSignatures()[0]?.getParameters()[1]
    const initType = init && checker.getTypeOfSymbolAtLocation(init, fetchAlias)
    const method = initType?.getProperty('method')
    const methodType = method && checker.getTypeOfSymbolAtLocation(method, fetchAlias)
    if (!methodType || !methodType.isStringLiteral() || methodType.value !== 'GET') {
      problems.push(`${OPTIONS_FILE}: LogQueryFetch init.method is not the literal 'GET'`)
    }
  }
  return problems
}

const config = ts.getParsedCommandLineOfConfigFile(
  join(PROJECT, 'tsconfig.json'),
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    }
  }
)
const program = ts.createProgram(config.fileNames, config.options)
const checker = program.getTypeChecker()
const files = program.getSourceFiles().filter((file) => isAdminSource(file.fileName))

const problems = [...checkBoundaryTypes(program, checker)]
for (const file of files) {
  for (const diagnostic of program.getSemanticDiagnostics(file)) {
    const { line } = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0)
    problems.push(
      `${relative(PROJECT, file.fileName)}:${line + 1}: type error: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`
    )
  }
  problems.push(...checkFile(file, checker))
}

if (problems.length > 0) {
  console.error('admin type gate FAILED:\n')
  for (const problem of problems) {
    console.error(`  ✗ ${problem}`)
  }
  console.error(
    '\nThe ./admin subpath reaches the store only through StoreClient.get, whose `path` is the\n' +
      'StorePath union, and through LogQueryFetch, whose method is GET. A path outside the union is a\n' +
      'design decision, not a list edit.'
  )
  process.exit(1)
}

console.log(`admin type gate passed (${files.length} files checked)`)
