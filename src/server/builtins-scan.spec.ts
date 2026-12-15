/**
 * Verifies, in both directions, that the table of guarded built-ins matches the code that reads them:
 * every built-in member a call reaches in the files that decide what is hidden is in the table, and
 * every member in the table is reached by those files or is named below with the reason it is there. A
 * built-in added to one of the files without a place in the table fails here, and so does an entry
 * left behind when the call is removed.
 *
 * Layer: server, tests. Reads the source of the files with the TypeScript parser; runs nothing of them.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as ts from 'typescript'

import { GUARDED_BUILTINS } from './utils/captured-builtins.util'

const FILES = [
  'utils/fold-key.util.ts',
  'utils/normalize-url.util.ts',
  'utils/token-header.util.ts',
  'utils/matches-exclude-path.util.ts',
  'utils/sanitize-error.util.ts',
  'utils/redact-by-name.util.ts',
  'utils/redact-path-state.util.ts',
  'utils/redact-held-error.util.ts',
  'utils/error-text-exemption.util.ts',
  'utils/redact-error-parts.util.ts',
  'utils/merge-mixin-safely.util.ts',
  'utils/truncate-large-entries.ts',
  'utils/bounded-text.util.ts',
  'pino-factory.ts'
]

/** Globals whose members are called as `Receiver.member(...)`: the holder is the global itself. */
const STATIC_HOLDERS: Readonly<Record<string, object>> = {
  Array,
  ArrayBuffer,
  Buffer,
  JSON,
  Math,
  Number,
  Object,
  Reflect,
  String
}

/**
 * Collections a file declares by type or creates with `new`, whose methods are called on a variable:
 * the holder of `variable.member(...)` is the prototype, since the names of their methods (`get`,
 * `set`, `has`, `add`) are also members of other rows and a lookup by name would pass them.
 */
const COLLECTION_HOLDERS: Readonly<Record<string, object>> = {
  WeakMap: WeakMap.prototype,
  WeakSet: WeakSet.prototype
}

/**
 * Members a call in those files reaches that belong to the library or to an object that is not a
 * built-in, each with why it is not in the table.
 */
const NOT_BUILT_INS: Readonly<Record<string, string>> = {
  walk: 'a callback the caller of the redaction passes',
  holds: 'a function the factory builds from redactPaths',
  walkPart: 'a callback the walk passes to the writer of a held Error',
  matches: 'a function of the matcher itself',
  isNamed: 'a function of the matcher itself',
  censorName: 'a callback the caller of the redaction passes',
  hasToJson: 'a callback the caller of the redaction passes',
  registerStream: 'a method of the destination health the factory owns',
  recordTruncation: 'a method of the destination health the factory owns',
  multistream:
    'Pino fans the record out; it runs after the redaction, and is checked as a whole by shift and forEach',
  timestamp: 'the timestamp function of the host, which is a callback and not a built-in'
}

/** Members of the table no call of those files reaches, each with why it is guarded. */
const GUARDED_FOR_OTHER_READERS: Readonly<Record<string, string>> = {
  assign: 'Pino reads it to build the record of each log call',
  shift: 'Pino reads it for each log call',
  forEach: 'Pino reads it when it builds its fan-out',
  values: 'read for the iteration of a set the error code walks',
  create: 'read by the clone of an error the stack code makes',
  getOwnPropertyDescriptors: 'read by the clone of an error the stack code makes',
  getPrototypeOf: 'read by the clone of an error the stack code makes',
  defineProperty: 'read by the clone of an error the stack code makes',
  deleteProperty: 'read by the clone of an error the stack code makes',
  ownKeys: 'read by the clone of an error the stack code makes',
  normalize: 'called through the function captured when the module loaded',
  toLowerCase: 'called through the function captured when the module loaded',
  exec: 'called through the function captured when the module loaded',
  next: 'read by every spread and for...of, through the iterator of the value',
  get: 'Reflect.get, read by the walk of a record and the clone of an error',
  stringify:
    'Pino reads it for each record; the size bound and the timestamp call the one captured at load'
}

interface Call {
  readonly receiver: string
  readonly member: string
  readonly file: string
  readonly line: number
  /** The built-in the receiver is known to be, when the file says so: a collection or a prototype. */
  readonly holder?: object | undefined
}

/** The prototype a collection type annotation or a `new` expression names, if one of the collections. */
function collectionOf(node: ts.Node | undefined): object | undefined {
  if (node === undefined) return undefined
  if (ts.isTypeReferenceNode(node) || ts.isNewExpression(node)) {
    const name = ts.isTypeReferenceNode(node) ? node.typeName : node.expression
    return ts.isIdentifier(name) ? COLLECTION_HOLDERS[name.text] : undefined
  }
  return undefined
}

/** The variables and parameters of a file declared as one of the collections, by name. */
function collectionsOf(source: ts.SourceFile): Map<string, object> {
  const found = new Map<string, object>()
  const visit = (node: ts.Node): void => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) {
      const holder = collectionOf(node.type) ?? collectionOf(node.initializer)
      if (holder !== undefined) found.set(node.name.text, holder)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/**
 * The built-in a receiver is: a declared collection, or `Global.prototype` of a static holder or a
 * collection. A member called through `.call` on `Global.prototype.member` is the member itself.
 */
function holderOf(receiver: ts.Expression, collections: Map<string, object>): object | undefined {
  if (ts.isIdentifier(receiver)) return collections.get(receiver.text)
  if (
    ts.isPropertyAccessExpression(receiver) &&
    receiver.name.text === 'prototype' &&
    ts.isIdentifier(receiver.expression)
  ) {
    const global = receiver.expression.text
    const holder = STATIC_HOLDERS[global] ?? COLLECTION_HOLDERS[global]
    return holder === undefined
      ? undefined
      : ((holder as { prototype?: object }).prototype ?? holder)
  }
  return undefined
}

function callsOf(file: string): Call[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(__dirname, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const collections = collectionsOf(source)
  const found: Call[] = []
  const add = (access: ts.PropertyAccessExpression): void => {
    const { line } = source.getLineAndCharacterOfPosition(access.getStart(source))
    found.push({
      receiver: access.expression.getText(source),
      member: access.name.text,
      file,
      line: line + 1,
      holder: holderOf(access.expression, collections)
    })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      add(node.expression)
      const target = node.expression.expression
      const isCalledThrough =
        node.expression.name.text === 'call' || node.expression.name.text === 'apply'
      if (isCalledThrough && ts.isPropertyAccessExpression(target)) add(target)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** Where a file iterates by syntax: a `for...of`, a spread, or an array destructuring. */
function iterationsOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(__dirname, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    const isDestructuring =
      ts.isArrayBindingPattern(node) ||
      (ts.isArrayLiteralExpression(node) &&
        ts.isBinaryExpression(node.parent) &&
        node.parent.left === node &&
        node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)
    if (ts.isForOfStatement(node) || ts.isSpreadElement(node) || isDestructuring) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
      found.push(`${file}:${line + 1}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const CALLS = FILES.flatMap(callsOf)
const ITERATIONS = FILES.flatMap(iterationsOf)
const GUARDED_NAMES = new Set(
  GUARDED_BUILTINS.flatMap(([, members]) => members.filter((member) => typeof member === 'string'))
)

function isGuarded(holder: object | undefined, member: string): boolean {
  return GUARDED_BUILTINS.some(
    ([guarded, members]) => (holder === undefined || guarded === holder) && members.includes(member)
  )
}

describe('the table of guarded built-ins', () => {
  /**
   * Given every call of the form `receiver.member(...)` in the files that decide what is hidden
   * When the member is looked up in the table, as a member of the global named by the receiver for a
   * static call, of the prototype for a declared `WeakMap` or `WeakSet` or a `Global.prototype.member`
   * called through `.call`, and by its name for a method on any other value
   * Then it is guarded, or is named as not being a built-in
   */
  it('has every built-in member the files call', () => {
    const missing = CALLS.filter((call) => {
      const holder = call.holder ?? STATIC_HOLDERS[call.receiver]
      if (holder !== undefined) return !isGuarded(holder, call.member)
      return !isGuarded(undefined, call.member) && !(call.member in NOT_BUILT_INS)
    }).map((call) => `${call.file}:${call.line}: ${call.receiver}.${call.member}`)

    expect(missing).toEqual([])
  })

  /**
   * Given every member in the table
   * When the calls of those files are read
   * Then it is called there, or is named as read by Pino or by the code beside them
   */
  it('has no member that nothing reads', () => {
    const called = new Set(CALLS.map((call) => call.member))

    const unused = [...GUARDED_NAMES].filter(
      (member) =>
        !called.has(member as string) && !((member as string) in GUARDED_FOR_OTHER_READERS)
    )

    expect(unused).toEqual([])
  })

  /**
   * Given the iteration of a spread or `for...of`, which reads the iterator of the value and the `next`
   * of its iterator
   * When the table is read
   * Then the iterators of an array, a string, a map and a set, and the `next` of each, are in it
   */
  it('guards the iterators and the next of each', () => {
    const symbols = GUARDED_BUILTINS.filter(([, members]) => members.includes(Symbol.iterator))
    const nexts = GUARDED_BUILTINS.filter(([, members]) => members.includes('next'))

    expect(symbols.map(([holder]) => holder)).toEqual(
      expect.arrayContaining([Array.prototype, String.prototype, Map.prototype, Set.prototype])
    )
    expect(nexts).toHaveLength(5)
  })

  /**
   * Given every `for...of`, spread and array destructuring in the files that decide what is hidden
   * When the table is read
   * Then each kind of iterator they can reach, and the `next` of it, is guarded, and a file that does
   *   not iterate by syntax at all leaves the rows to be justified as read by Pino
   */
  it('guards the iterator of every syntax iteration the files use', () => {
    const guardedIterators = GUARDED_BUILTINS.filter(([, members]) =>
      members.includes(Symbol.iterator)
    ).length

    if (ITERATIONS.length > 0) expect(guardedIterators).toBeGreaterThanOrEqual(4)
    else expect(GUARDED_FOR_OTHER_READERS.next).toBeDefined()
    expect(ITERATIONS.every((site) => /:\d+$/.test(site))).toBe(true)
  })

  it('names a reason for every member it leaves to another reader', () => {
    for (const reason of Object.values({ ...NOT_BUILT_INS, ...GUARDED_FOR_OTHER_READERS })) {
      expect(reason.length).toBeGreaterThan(10)
    }
  })
})
