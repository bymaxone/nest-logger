/**
 * The schema of a batch: each field's rule at its edge.
 *
 * Layer: server, tests. The ingest subpath.
 */
import { batch, errorReport, violationReport, vitalReport } from '../__tests__/ingest.fixtures'
import { readBatch } from './validate-batch'

const read = (body: unknown): boolean => readBatch(body, 3) !== undefined
const one = (report: Record<string, unknown>): boolean => read(batch(report))
const without = (report: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(report).filter(([name]) => name !== key))

describe('readBatch', () => {
  it('returns the batch it was given', () => {
    const body = { ...batch(errorReport(), violationReport(), vitalReport()), app: 'shop' }

    expect(readBatch(body, 3)).toBe(body)
  })

  // A fixed label, not %j: the batch holds the instant of the run, and a title that changes
  // between runs is a test the mutation inventory cannot find again.
  it.each<[string, unknown]>([
    ['null', null],
    ['undefined', undefined],
    ['a number', 7],
    ['a text', 'x'],
    ['an array with no members', []],
    ['an array holding a batch', [batch(errorReport())]]
  ])('refuses %s', (_case, body) => {
    expect(read(body)).toBe(false)
  })

  it.each<[string, Record<string, unknown>]>([
    ['another version', { v: 2 }],
    ['a version as text', { v: '1' }],
    ['no release', { release: undefined }],
    ['an empty release', { release: '' }],
    ['a release of 65 characters', { release: 'a'.repeat(65) }],
    ['a release with a space', { release: 'a b' }],
    ['a release with a newline at its end', { release: 'a\n' }],
    ['a bad app', { app: 'a/b' }],
    ['reports that are no array', { reports: {} }],
    ['no report', { reports: [] }],
    ['more reports than allowed', { reports: Array(4).fill(errorReport()) }],
    ['a report that is no object', { reports: [null] }],
    ['an unknown key', { extra: 1 }]
  ])('refuses %s', (_case, change) => {
    expect(read({ ...batch(errorReport()), ...change })).toBe(false)
  })

  it('refuses a batch that lacks a member', () => {
    for (const key of ['v', 'release', 'reports']) {
      expect(read(without(batch(errorReport()), key))).toBe(false)
    }
  })

  it('refuses an own __proto__ key at either level', () => {
    const text = JSON.stringify(batch(errorReport()))

    expect(read(JSON.parse(`{"__proto__":{},${text.slice(1)}`))).toBe(false)
    expect(read(JSON.parse(text.replace('{"kind"', '{"__proto__":{},"kind"')))).toBe(false)
  })

  it.each([
    ['error', errorReport(), ['kind', 'occurredAt', 'route', 'name', 'message', 'handled']],
    [
      'contract violation',
      violationReport(),
      ['kind', 'occurredAt', 'route', 'method', 'endpoint', 'problem']
    ],
    ['web vital', vitalReport(), ['kind', 'occurredAt', 'route', 'name', 'value']]
  ])('refuses a %s report that lacks a required field', (_kind, report, keys) => {
    for (const key of keys) expect(one(without(report, key))).toBe(false)
  })

  it.each<[string, Record<string, unknown>]>([
    ['an unknown kind', errorReport({ kind: 'other' })],
    ['a field of another kind', errorReport({ value: 1 })],
    ['an identifier on a vital', vitalReport({ requestId: 'r' })],
    ['a name of 129 characters', errorReport({ name: 'a'.repeat(129) })],
    ['a message of 1025 characters', errorReport({ message: 'a'.repeat(1025) })],
    ['a message that is no text', errorReport({ message: 1 })],
    ['handled as text', errorReport({ handled: 'true' })],
    ['a stack that is no text', errorReport({ stack: ['a'] })],
    ['a request id that is no text', errorReport({ requestId: 1 })],
    ['a trace id that is no text', errorReport({ traceId: null })],
    ['a route with no slash', errorReport({ route: 'a' })],
    ['a route with a query', errorReport({ route: '/a?b' })],
    ['a route with a fragment', errorReport({ route: '/a#b' })],
    ['a route of 257 characters', errorReport({ route: `/${'a'.repeat(256)}` })],
    ['an empty route', errorReport({ route: '' })],
    ['an instant that is no text', errorReport({ occurredAt: 0 })],
    ['a date with no time', errorReport({ occurredAt: '2026-05-04' })],
    ['an instant with no zone', errorReport({ occurredAt: '2026-05-04T12:00:00' })],
    ['a month 13', errorReport({ occurredAt: '2026-13-04T12:00:00Z' })],
    ['a month 0', errorReport({ occurredAt: '2026-00-04T12:00:00Z' })],
    ['a day 0', errorReport({ occurredAt: '2026-05-00T12:00:00Z' })],
    ['a 30 February', errorReport({ occurredAt: '2026-02-30T12:00:00Z' })],
    ['an hour 24', errorReport({ occurredAt: '2026-05-04T24:00:00Z' })],
    ['an unknown method', violationReport({ method: 'get' })],
    ['an empty endpoint', violationReport({ endpoint: '' })],
    ['an unknown problem', violationReport({ problem: 'x' })],
    ['a status of 99', violationReport({ status: 99 })],
    ['a status of 600', violationReport({ status: 600 })],
    ['a fractional status', violationReport({ status: 200.5 })],
    ['a pointer with no slash', violationReport({ pointer: 'a' })],
    ['a pointer with a bad escape', violationReport({ pointer: '/a~2' })],
    ['a pointer of 257 characters', violationReport({ pointer: `/${'a'.repeat(256)}` })],
    ['a type name of 65 characters', violationReport({ expected: 'a'.repeat(65) })],
    ['a received that is no text', violationReport({ received: 1 })],
    ['an unknown vital', vitalReport({ name: 'FID' })],
    ['a negative value', vitalReport({ value: -1 })],
    ['a value over the limit', vitalReport({ value: 600_001 })],
    ['an endless value', vitalReport({ value: Number.POSITIVE_INFINITY })],
    ['a value as text', vitalReport({ value: '1' })],
    ['an unknown navigation type', vitalReport({ navigationType: 'x' })]
  ])('refuses %s', (_case, report) => {
    expect(one(report)).toBe(false)
  })

  it.each<[string, Record<string, unknown>]>([
    ['a name of 128 characters', errorReport({ name: 'a'.repeat(128) })],
    ['an empty message', errorReport({ message: '' })],
    ['a long stack', errorReport({ stack: 'a'.repeat(20_000) })],
    ['a route of 256 characters', errorReport({ route: `/${'a'.repeat(255)}` })],
    ['a leap day', errorReport({ occurredAt: '2028-02-29T23:59:59.123456789+05:30' })],
    ['the 31 December', errorReport({ occurredAt: '2026-12-31T00:00:00-23:59' })],
    ['an empty pointer', violationReport({ pointer: '' })],
    ['an escaped pointer', violationReport({ pointer: '/a~0b~1c/' })],
    ['the edges of a status', violationReport({ status: 100 })],
    ['the highest status', violationReport({ status: 599 })],
    ['a value of zero', vitalReport({ value: 0 })],
    ['the highest value', vitalReport({ value: 600_000 })]
  ])('takes %s', (_case, report) => {
    expect(one(report)).toBe(true)
  })

  it('takes the first day of the first month', () => {
    expect(one(errorReport({ occurredAt: '2026-01-01T00:00:00.000Z' }))).toBe(true)
  })
})
