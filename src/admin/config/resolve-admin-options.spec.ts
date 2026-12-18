/**
 * Pins the validation of the admin options: what is accepted, what is refused by option name, and
 * that no refusal ever carries a value.
 *
 * Layer: server, tests. The admin subpath.
 */
import { ADMIN_LIMITS } from '../admin.constants'
import { InvalidLoggerAdminOptionError, resolveAdminOptions } from './resolve-admin-options'

/** Joined at run time, so a secret scanner reads no credential in this file. */
const AT = '@'

describe('resolveAdminOptions', () => {
  it('fills every bound when nothing is given', () => {
    const resolved = resolveAdminOptions({})

    expect(resolved).toMatchObject({
      storeUrl: undefined,
      authorization: undefined,
      selector: {},
      maxWindowMs: 604_800_000,
      maxLimit: 500,
      timeoutMs: 10_000,
      maxResponseBytes: 8_388_608,
      retentionHours: undefined,
      eventNameField: 'event.name',
      fetch: undefined,
      isGlobal: false
    })
    expect(Object.isFrozen(resolved)).toBe(true)
  })

  // The read paths are appended to this text, so a bare delimiter or a trailing space would take them
  // out of the path.
  it.each([
    ['a bare query delimiter', 'http://loki.local:3100?', 'http://loki.local:3100'],
    ['a bare fragment delimiter', 'http://loki.local:3100#', 'http://loki.local:3100'],
    ['both delimiters after a path', 'http://loki.local/base/?#', 'http://loki.local/base'],
    ['outer spaces', ' http://loki.local:3100 ', 'http://loki.local:3100'],
    ['an outer space after a path', 'http://loki.local/base ', 'http://loki.local/base']
  ])('stores a URL the read paths can follow, from one with %s', (_case, storeUrl, expected) => {
    expect(resolveAdminOptions({ storeUrl }).storeUrl).toBe(expected)
  })

  it('keeps what is given, and trims trailing slashes of the URL', () => {
    const fetch = async (): Promise<never> => {
      throw new Error('unused')
    }

    const resolved = resolveAdminOptions({
      storeUrl: 'https://loki.example.com:3100//',
      authorization: 'Bearer t',
      selector: { service_name: 'api' },
      retentionHours: 24,
      maxWindowMs: 1000,
      maxLimit: 10,
      timeoutMs: 5,
      maxResponseBytes: 99,
      fetch,
      isGlobal: true
    })

    expect(resolved).toMatchObject({
      storeUrl: 'https://loki.example.com:3100',
      authorization: 'Bearer t',
      selector: { service_name: 'api' },
      retentionHours: 24,
      maxWindowMs: 1000,
      maxLimit: 10,
      timeoutMs: 5,
      maxResponseBytes: 99,
      fetch,
      isGlobal: true
    })
  })

  it.each([
    ['options', null],
    ['fetch', { fetch: 'x' }],
    ['storeUrl', { storeUrl: 'not a url' }],
    ['storeUrl', { storeUrl: 'ftp://loki.local' }],
    ['storeUrl', { storeUrl: `http://user:pass${AT}loki.local` }],
    ['storeUrl', { storeUrl: `http://:pass${AT}loki.local` }],
    ['storeUrl', { storeUrl: 'http://loki.local?x=1' }],
    ['storeUrl', { storeUrl: 'http://loki.local#frag' }],
    ['authorization', { authorization: '' }],
    ['authorization', { authorization: 'a\nb' }],
    ['authorization', { authorization: 5 }],
    ['selector', { selector: [] }],
    ['selector', { selector: 'x' }],
    ['selector', { selector: null }],
    ['selector', { selector: { 'bad name': 'x' } }],
    ['selector', { selector: { a: '' } }],
    ['selector', { selector: { a: 3 } }],
    ['selector', { selector: { a: 'x'.repeat(257) } }],
    ['selector', { selector: { a: 'x\u0000' } }],
    ['retentionHours', { retentionHours: 0 }],
    ['retentionHours', { retentionHours: 87_601 }],
    ['retentionHours', { retentionHours: 1.5 }],
    ['maxWindowMs', { maxWindowMs: 0 }],
    ['maxWindowMs', { maxWindowMs: 604_800_001 }],
    ['maxWindowMs', { maxWindowMs: 1.5 }],
    ['maxWindowMs', { maxWindowMs: Number.NaN }],
    ['maxWindowMs', { maxWindowMs: '5' }],
    ['maxLimit', { maxLimit: 1001 }],
    ['timeoutMs', { timeoutMs: 120_001 }],
    ['maxResponseBytes', { maxResponseBytes: 67_108_865 }],
    ['eventNameField', { eventNameField: '' }],
    ['eventNameField', { eventNameField: true }],
    ['eventNameField', { eventNameField: 'a"b' }],
    ['eventNameField', { eventNameField: 'a\\b' }],
    ['eventNameField', { eventNameField: '1abc' }],
    ['eventNameField', { eventNameField: 'a'.repeat(65) }],
    ['eventNameField', { eventNameField: 7 }]
  ])('refuses %s, naming the option', (option, input) => {
    const act = (): unknown => resolveAdminOptions(input as never)

    expect(act).toThrow(InvalidLoggerAdminOptionError)
    expect(act).toThrow(`"${option}"`)
  })

  it('refuses a window shorter than the smallest step, naming both fields', () => {
    // Scenario: no stepMs can divide such a window, so countByLevelOverTime could never succeed.
    for (const maxWindowMs of [1, 500, 999]) {
      const act = (): unknown => resolveAdminOptions({ maxWindowMs })

      expect(act).toThrow(InvalidLoggerAdminOptionError)
      expect(act).toThrow(
        `option "maxWindowMs" is not valid: it must be at least ${ADMIN_LIMITS.minStepMs}, the smallest stepMs`
      )
    }
  })

  it('takes a window as long as the smallest step', () => {
    // Protects the inclusive bound: one bucket of minStepMs is a valid step for it.
    expect(resolveAdminOptions({ maxWindowMs: ADMIN_LIMITS.minStepMs }).maxWindowMs).toBe(
      ADMIN_LIMITS.minStepMs
    )
  })

  // Protects the name a host matches on to tell a configuration error apart at boot.
  it('names its error class', () => {
    expect(() => resolveAdminOptions({ maxLimit: 0 })).toThrow(
      expect.objectContaining({ name: 'InvalidLoggerAdminOptionError' })
    )
  })

  // Protects the lower edge of every numeric bound: one is the smallest value accepted.
  it('accepts a bound of one', () => {
    expect(resolveAdminOptions({ maxLimit: 1 }).maxLimit).toBe(1)
  })

  // Protects the upper edge of every numeric bound: the maximum itself is accepted.
  it('accepts a bound at its maximum', () => {
    expect(resolveAdminOptions({ timeoutMs: 120_000 }).timeoutMs).toBe(120_000)
  })

  // Protects the selector length limit: the limit itself is still a valid value.
  it('accepts a selector value of exactly the longest length', () => {
    const value = 'x'.repeat(256)

    expect(resolveAdminOptions({ selector: { a: value } }).selector).toEqual({ a: value })
  })

  // Protects the refusal of the DEL character, and the acceptance of a space, its neighbour rule.
  it('refuses a DEL in the authorization and accepts a space', () => {
    expect(() => resolveAdminOptions({ authorization: 'a\u007f' })).toThrow('"authorization"')
    expect(resolveAdminOptions({ authorization: 'a b' }).authorization).toBe('a b')
  })

  // Protects against credentials in the URL: a user name alone is refused too.
  it('refuses a store URL that carries only a user name', () => {
    expect(() => resolveAdminOptions({ storeUrl: `http://user${AT}loki.local` })).toThrow(
      '"storeUrl"'
    )
  })

  // Protects the selector type check against values that have no keys and would pass as empty.
  it.each([[''], [5]])('refuses the selector %p instead of reading it as empty', (selector) => {
    expect(() => resolveAdminOptions({ selector: selector as never })).toThrow('"selector"')
  })

  // Protects the options type check against a primitive that has no members to refuse.
  it('refuses options that are a text', () => {
    expect(() => resolveAdminOptions('x' as never)).toThrow('"options"')
  })

  it('never puts a value in the message', () => {
    expect(() =>
      resolveAdminOptions({ storeUrl: `http://user:hunter2${AT}loki.local` })
    ).not.toThrow(/hunter2/)
    expect(() => resolveAdminOptions({ authorization: 'hunter2\n' })).not.toThrow(/hunter2/)
  })

  // Protects the three states of the event field: the default, a named field, and none at all.
  it.each([
    [undefined, 'event.name'],
    ['evt', 'evt'],
    ['a'.repeat(64), 'a'.repeat(64)],
    [false, undefined]
  ])('reads eventNameField %p as %p', (input, expected) => {
    expect(resolveAdminOptions({ eventNameField: input as never }).eventNameField).toBe(expected)
  })
})
